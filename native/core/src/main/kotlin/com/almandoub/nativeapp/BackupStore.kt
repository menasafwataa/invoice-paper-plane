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
/**
 * `sql` مقروء من بره: مستندات الطلبيات وعروض الأسعار (`DocStore`) بتشتغل على نفس القاعدة
 * بنفس الواجهة، عشان يبقى في مقبض قاعدة واحد على الجهاز.
 */
/** **شركة** (قرار مينا ١ يناير ٢٠٢٧): كل شركة بياناتها وترقيمها لوحدها. */
data class Company(val id: String, val name: String, val address: String, val phone: String)

/** الشركة المزروعة اللي كل الصفوف القديمة بتتختم بيها. */
const val DEFAULT_COMPANY_ID = "main"

class BackupStore(val sql: Sql, private val dbBytesProvider: () -> Long = { 0L }) {

    /**
     * **قياس بس**: مستمع لكل خطوة جوه مسار الحفظ (اسم الخطوة، مللي). `null` في التطبيق،
     * وبيتركّب في الهارنس عشان نعرف الوقت بيروح فين بالظبط بدل التخمين.
     */
    var saveTrace: ((String, Long) -> Unit)? = null

    /**
     * **إحنا جوه معاملة الترقية** (٢ يناير ٢٠٢٧): `ensureAdditions` بتتنادى من `createSchema`
     * جوه `migrate`، وممنوع تشغّل معاملات ابنة هناك (فشلها بيرجّع الترقية كلها بصمت على أندرويد).
     */
    private var inMigration = false

    /**
     * **بيتنادى لما مستند يتشال** — التطبيق بيوصّله بـ`Photos.deleteForDoc` عشان ملفات
     * الصور تتمسح مع المستند ومفيش ملفات يتيمة بتاكل مساحة التليفون.
     */
    var onDocDeleted: ((String) -> Unit)? = null

    private inline fun <T> step(label: String, block: () -> T): T {
        val sink = saveTrace ?: return block()
        val t0 = System.nanoTime()
        try {
            return block()
        } finally {
            sink(label, (System.nanoTime() - t0) / 1_000_000)
        }
    }

    companion object {
        val CAIRO: ZoneId = ZoneId.of("Africa/Cairo")

        /** إصدار شكل القاعدة. لو الموجود على الجهاز بنفس الرقم، مش بنعيد إنشاء الجداول كل فتحة. */
        const val SCHEMA_VERSION = 15

        /** إصدار الإضافات اللي بتتحط على قاعدة موجودة من غير مسح (مستويات الوحدة ٣ و٤ + `settings` + الباركود + الضريبة + عروض الكميات + المندوبين والرقم البديل + المصروفات + `party_kind` + `pay_method` + `credit_limit`). */
        const val ADDITIONS = "12"

        /** **سطر السجل اللي بيكتبه الاستيراد** — ثابت واحد عشان الاختبارات والشاشة يتكلموا نفس اللغة. */
    const val IMPORT_ACTION = "مستورد"
    /** **سطر ملخّص الاستيراد** — action مختلف عن `IMPORT_ACTION`، عشان تنضيف السطور القديمة
     *  ما يمسحوش. السطر القديم كان سطر لكل مستند؛ الملخّص سطر واحد لكل استيراد. */
    const val IMPORT_SUMMARY_ACTION = "ملخص-استيراد"
    const val IMPORT_WHO = "استيراد"

    /** **الجداول اللي معرّفها هو المفتاح الأساسي** — السطر المكرّر فيها بيتحوّل لسطر واحد عند
     *  الاستيراد، فالتقرير لازم يقول ده بدل «استيراد ناقص» (٢ يناير ٢٠٢٧). */
    private val KEYED_TABLES = setOf("invoices", "invoice_items", "payments", "products", "customers", "suppliers")

    /** إصدار فهرس بحث الأطراف — لو اتغيّر، الفهرس بيتبني من جديد أول بحث. */
        const val PARTY_INDEX_VERSION = "1"
        /** نسخة فهرس بحث الأصناف (اسم · كود · باركود · كود بديل). */
        const val ITEM_INDEX_VERSION = "1"

        /** مفتاح بنود المصروفات في جدول `settings` — بند في كل سطر. */
        const val CATEGORY_KEY = "expense_categories"

        /** بنود البداية؛ المستخدم بيقدر يضيف عليها زي ما يحب. */
        val DEFAULT_CATEGORIES = listOf(
            "إيجار", "كهربا", "نت", "بترول", "مواصلات", "مرتبات", "تليفون",
            "صيانة", "تغذية", "نثريات",
        )
    }

    /**
     * هل القاعدة اللي فتحناها بنفس الشكل الحالي؟ قراءتين رخيصين بس، بدل ١٥ عملية إنشاء في كل فتحة.
     * (مش بنستخدم `user_version` لأن `SQLiteOpenHelper` بيكتبه لوحده فبيبقى مضلّل.)
     */
    fun schemaReady(): Boolean {
        return try {
            val hasTable = sql.query(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='chunks' LIMIT 1",
            ).isNotEmpty()
            if (!hasTable) return false
            val hasMeta = sql.query(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='meta' LIMIT 1",
            ).isNotEmpty()
            if (!hasMeta) return false
            val v = sql.query("SELECT value FROM meta WHERE key = 'schema_version'").firstOrNull()?.get(0) as? String
            v == SCHEMA_VERSION.toString()
        } catch (e: Throwable) {
            false
        }
    }

    fun markSchemaReady() {
        putMeta("schema_version", SCHEMA_VERSION.toString())
    }


    /**
     * **ترقية أمامية بتحافظ على كل صف**: بتكمّل الجداول والأعمدة الناقصة بـALTER/CREATE
     * من غير ما تمسح أي جدول، وبتحوّل شكل `rows` القديم (0.1.0) لقطع `chunks`، وبتعيد بناء
     * جداول العرض من النسخة الأصلية في `chunks`، وبعدين بتعيد حساب المشتقات.
     * كلها جوه معاملة واحدة: لو حصل أي فشل القاعدة القديمة تفضل زي ما هي.
     */
    fun migrate(onProgress: (String) -> Unit = {}) {
        // **الترقية نفسها في معاملة واحدة، والجداول المشتقة بعدها** (٢ يناير ٢٠٢٧):
        // `SQLiteDatabase` بتاعة أندرويد بتعلّم المعاملة الأب فاشلة لو معاملة ابنة فشلت
        // (`mChildFailed`)، فـ`endTransaction` بترجّع الترقية كلها **بصمت** — من غير أي استثناء
        // يوصل للمستدعي. أي معاملة ابنة (`party_day` · `daily_product` · `syncSideProjections`)
        // كانت جوه الترقية كانت بتعمل ده بالظبط: القاعدة تفضل بشكلها القديم و`schemaReady`
        // تفضل false، والترقية تعيد نفسها كل فتحة. عشان كده بقوا بره المعاملة.
        inMigration = true
        try {
            sql.transaction {
                val hadChunks = tableExists("chunks") && chunkCount() > 0
                val legacyRows = tableExists("rows") && countTable("rows") > 0
                createSchema()
                ensureColumns()
                // **تقدّم الترقية** (ob-116): على ٣٠٠ ألف مستند الترقية بتاخد دقايق، وقبل كده
                // كانت شاشة بيضا من غير أي كلام — المستخدم يفتكر البرنامج واقف.
                onProgress("بجهّز الشكل…")
                if (!hadChunks && legacyRows) convertLegacyRows()
                if (chunkCount() > 0) {
                    onProgress("بحدّث بياناتك… (" + chunkCount() + " شريحة)")
                    rebuildProjectionsFromChunks()
                }
                // **يوم القاهرة للصفوف القديمة**: عمود اتضاف بـALTER، فالصفوف اللي قبله فاضي يومها،
                // والجداول المشتقة بتاعة اليوم بترفضه (`NOT NULL`). بنحسبه من تاريخ المستند.
                onProgress("بظبّط التواريخ…")
                backfillInvoiceDays()
                // الترقية بتحصل مع أول فتحة: على قاعدة كبيرة الحساب الكامل بيموت رام، فبيدخل بالدفعات.
                derivedSafe()
                markSchemaReady()
            }
        } finally {
            inMigration = false
        }
        // **بعد ما المعاملة تكمّل** — ولو أي خطوة هنا فشلت، الخطأ بيطلع للمستخدم بدل ما يعدّي
        // كأن الترقية نجحت وهي راجعة.
        rebuildDerivedAfterMigration()
    }

    /**
     * **الجداول المشتقة والمساندة بعد معاملة الترقية** (٢ يناير ٢٠٢٧).
     * ممنوع تتنادى جوه المعاملة: كل واحدة منهم بتفتح معاملة خاصة بيها، وفشل معاملة ابنة بيرجّع
     * معاملة الترقية كلها بصمت على أندرويد. ومفيش `catch` هنا بقصد: فشل الترقية لازم يبان.
     */
    private fun rebuildDerivedAfterMigration() {
        syncSideProjections()
        if (!partyDayReady()) rebuildPartyDay()
        if (!dailyProductsReady()) rebuildDailyProducts()
    }

    /**
     * **يوم القاهرة للصفوف اللي `cairo_day` بتاعها فاضي** — بيحسبه من تاريخ المستند نفسه.
     * من غير كده `party_day` و`daily_product` بيرموا `NOT NULL constraint failed` على أي قاعدة
     * قديمة فيها صف فاتورة اتكتب قبل ما العمود ده يتضاف.
     */
    /**
     * **تعبئة `promo_saved` مرة واحدة** (ob-111b): العمود جديد، فكل بند قديم قيمته فاضية،
     * وسطر «وفّرت في الفاتورة دي … من عروض الكميات» بقى صفر واختفى من ورق كل فاتورة قديمة.
     *
     * بنعبّيه من **خصم السطر** (`discount_amount`) للبنود اللي عليها اسم عرض بس. ده **خانة عرض
     * بحتة**: مفيش إجمالي ولا رصيد ولا ربح بيتحسب من العمود ده (`total` و`party_effect` هما
     * المصدر)، فأرقام المستخدم ما بتتغيّرش ولا قرش.
     *
     * العلامة `promo_saved_backfill` بتتحط بعد النجاح بس — فلو القاعدة اتقفلت في النص، الفتحة
     * الجاية تكمّل بدل ما تسيبها ناقصة.
     */
    private fun backfillPromoSaved() {
        val done = try {
            sql.query("SELECT value FROM meta WHERE key = 'promo_saved_backfill'").firstOrNull()?.get(0) as? String
        } catch (ignored: Throwable) {
            null
        }
        if (done == "1") return
        try {
            sql.exec(
                "UPDATE invoice_items SET promo_saved = COALESCE(discount_amount,0) " +
                    "WHERE promo_saved IS NULL AND COALESCE(promo_name,'') <> ''",
            )
            putMeta("promo_saved_backfill", "1")
        } catch (ignored: Throwable) {
            // القاعدة مش جاهزة للأعمدة لسه — الفتحة الجاية تعيد.
        }
    }

    private fun backfillInvoiceDays() {
        val rows = sql.query(
            "SELECT id, created_at FROM invoices WHERE cairo_day IS NULL OR TRIM(cairo_day) = ''",
        )
        for (r in rows) {
            val id = r[0] as? String ?: continue
            val day = cairoDay(r[1] as? String)
            if (day.isEmpty()) continue
            sql.exec("UPDATE invoices SET cairo_day = ?, cairo_month = ? WHERE id = ?", listOf(day, day.take(7), id))
        }
    }

    private fun tableExists(name: String): Boolean =
        sql.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ? LIMIT 1", listOf(name)).isNotEmpty()

    private fun countTable(name: String): Int =
        (sql.query("SELECT COUNT(*) FROM $name").firstOrNull()?.get(0) as? Number)?.toInt() ?: 0

    private fun chunkCount(): Int = countTable("chunks")

    /** يحوّل جدول `rows` القديم (JSON نص لكل صف) إلى قطع `chunks` المضغوطة بنفس صيغة الاستيراد. */
    private fun convertLegacyRows() {
        val tables = sql.query("SELECT DISTINCT tbl FROM rows ORDER BY tbl")
            .mapNotNull { it.firstOrNull() as? String }
        for (tbl in tables) {
            var chunkNo = 0
            var inChunk = 0
            val buf = StringBuilder(1 shl 20)
            fun flush() {
                if (inChunk == 0) return
                val bytes = buf.toString().toByteArray(Charsets.UTF_8)
                val out = java.io.ByteArrayOutputStream(bytes.size / 4 + 64)
                GZIPOutputStream(out, 1 shl 15).use { it.write(bytes) }
                sql.exec(
                    "INSERT OR REPLACE INTO chunks(tbl, seq, rows, data) VALUES(?,?,?,?)",
                    listOf(tbl, chunkNo, inChunk, out.toByteArray()),
                )
                chunkNo++
                inChunk = 0
                buf.setLength(0)
            }
            for (r in sql.query("SELECT json FROM rows WHERE tbl = ? ORDER BY seq", listOf(tbl))) {
                val json = r.firstOrNull() as? String ?: continue
                if (inChunk > 0) buf.append(',')
                buf.append(json)
                inChunk++
                if (buf.length >= (1 shl 20)) flush()
            }
            flush()
        }
    }

    /** عدد الشرائح اللي بتتقرا في المرة — بيحدّ سقف الذاكرة وقت الترقية (ob-116). */
    private val CHUNK_READ_BATCH: Int = 40

    /** يعيد بناء جداول العرض من النسخة الأصلية المحفوظة في `chunks` (من غير مسح `chunks`). */
    private fun rebuildProjectionsFromChunks() {
        // بنعيد بناء الجداول اللي ليها صفوف أصلية في chunks بس. أي جدول مش موجود هناك
        // بيفضل زي ما هو — مفيش مسح لجدول مالوش نسخة أصلية.
        val chunkTables = sql.query("SELECT DISTINCT tbl FROM chunks")
            .mapNotNull { it.firstOrNull() as? String }.toSet()
        val hasParties = "customers" in chunkTables || "suppliers" in chunkTables
        for (t in listOf("invoices", "invoice_items", "parties", "payments", "products", "stock_movements", "price_lists", "price_list_prices")) {
            if (t in chunkTables || (t == "parties" && hasParties)) sql.exec("DELETE FROM $t")
        }
        // شرائح الكميات مشتقة من صفوف الأصناف: بتتبني تاني معاهم.
        if ("products" in chunkTables) {
            sql.exec("DELETE FROM product_qty_tiers")
            sql.exec("DELETE FROM product_qty_offers")
        }
        if ("invoices" in chunkTables) sql.exec("DELETE FROM invoice_raw")
        if ("invoice_items" in chunkTables) sql.exec("DELETE FROM item_chunk")
        // **الشرائح بتتقرا على دفعات** (ob-116): `sql.query` بترجّع النتيجة كلها في الذاكرة،
        // والاستعلام القديم كان بيجيب **كل شرائح القاعدة مرة واحدة** قبل أي معالجة — على ٣٠٠ ألف
        // فاتورة (٤٩٠ ميجا) ده OOM على سقف ٨٠٠ ميجا، والترقية بتفشل وتعيد نفسها كل فتحة.
        // الدفعات بتخلي الذاكرة ثابتة مهما كبرت القاعدة.
        var lastRowid = 0L
        while (true) {
            // **الترقيم بـ`rowid`**: ترتيب طبيعي رتيب على الجدول، وما بيتأثرش بصفوف `tbl` فاضي
            // ولا بيتعاد فيه (لو رقّمنا بـ`tbl, seq` كان أي صف مش مقروء بيلفّ الحلقة على نفسها).
            val page = sql.query(
                "SELECT rowid, tbl, seq, data FROM chunks WHERE rowid > ? ORDER BY rowid LIMIT " + CHUNK_READ_BATCH,
                listOf(lastRowid),
            )
            if (page.isEmpty()) break
            for (r in page) {
                lastRowid = (r[0] as? Number)?.toLong() ?: lastRowid
                val tbl = r[1] as? String ?: continue
                val seq = (r[2] as? Number)?.toInt() ?: continue
                val blob = r[3] as? ByteArray ?: continue
            if (blob.isEmpty()) continue
            val text = GZIPInputStream(blob.inputStream(), 1 shl 15).bufferedReader(Charsets.UTF_8).use { it.readText() }
            if (text.isBlank()) continue
            val arr = JSONArray("[" + text + "]")
            for (idx in 0 until arr.length()) {
                val row = arr.getJSONObject(idx)
                if (tbl == "invoices") {
                    val id = row.optString("id", "").ifEmpty { null }
                    if (id != null) sql.exec(
                        "INSERT OR REPLACE INTO invoice_raw(id, chunk, idx) VALUES(?,?,?)",
                        listOf(id, seq, idx),
                    )
                }
                if (tbl == "invoice_items") {
                    val inv = row.optString("invoice_id", "")
                    if (inv.isNotEmpty()) sql.exec(
                        "INSERT INTO item_chunk(invoice_id, seq) VALUES(?,?)",
                        listOf(inv, seq),
                    )
                }
                storeRow(tbl, row)
            }
            }
        }
    }

    /** الأعمدة اللي اتضافت عبر الإصدارات: أي عمود ناقص بيتضاف بـALTER، مش بمسح الجدول. */
    private fun ensureColumns() {
        val cols = mapOf(
            "invoices" to listOf(
                "number" to "TEXT", "number_tail" to "INTEGER", "type" to "TEXT",
                "party_id" to "TEXT", "party_name" to "TEXT", "total" to "REAL", "paid" to "REAL",
                "created_at" to "TEXT", "cairo_day" to "TEXT", "cairo_month" to "TEXT",
                "subtotal" to "REAL", "discount" to "REAL", "extra_charges" to "REAL", "notes" to "TEXT",
                "payment_recorded" to "INTEGER", "refund_cash" to "REAL",
                "party_effect" to "REAL", "effect_side" to "TEXT",
                "kept" to "INTEGER DEFAULT 1", "party_key" to "TEXT", "stock_applied" to "INTEGER",
                "updated_at" to "TEXT", "created_ms" to "INTEGER",
                "remaining" to "REAL", "paid_shown" to "REAL", "overpaid" to "REAL",
                "previous" to "REAL", "balance_after" to "REAL", "balance_block" to "TEXT",
                "ref_invoice_id" to "TEXT", "paid_parts" to "TEXT", "extra_charges_raw" to "TEXT",
                "created_by" to "TEXT",
                "lines_count" to "INTEGER", "lines_sum" to "REAL",
            ),
            "invoice_items" to listOf(
                "invoice_id" to "TEXT", "product_id" to "TEXT", "product_name" to "TEXT",
                "unit" to "TEXT", "qty" to "REAL", "price" to "REAL", "total" to "REAL",
                "unit_cost" to "REAL", "unit_factor" to "REAL", "expiry_date" to "TEXT",
                "discount_kind" to "TEXT", "discount_value" to "REAL", "discount_amount" to "REAL",
                "promo_name" to "TEXT",
                // **توفير العرض وقت التطبيق** (ob-95): رقم العرض نفسه، مش خصم السطر — عشان
                // تعديل الخصم بإيد المستخدم بعد كده ما يزوّدش «التوفير من العروض».
                "promo_saved" to "REAL",
            ),
            "parties" to listOf(
                "kind" to "TEXT", "name" to "TEXT", "phone" to "TEXT",
                "opening_balance" to "REAL", "balance" to "REAL", "price_list_id" to "TEXT",
                // **حد الائتمان**: بيتعبّى مرة واحدة وقت الترقية من صف الطرف في الملف، وبيتقرا من
                // العمود — مفيش قراءة JSON في مسار الفاتورة.
                "credit_limit" to "REAL",
                // **مكان الطرف** (١ يناير ٢٠٢٧): ترقية القواعد القديمة بنفس أسماء `visits`.
                "lat" to "REAL", "lon" to "REAL",
            ),
            "payments" to listOf(
                "party_type" to "TEXT", "party_id" to "TEXT", "amount" to "REAL",
                "method" to "TEXT", "created_at" to "TEXT", "invoice_id" to "TEXT",
                "cairo_day" to "TEXT", "direction" to "TEXT", "party_key" to "TEXT",
                "voucher_delta" to "REAL", "number" to "TEXT", "created_ms" to "INTEGER",
                "created_by" to "TEXT",
            ),
            "products" to listOf(
                "name" to "TEXT", "code" to "TEXT", "qty" to "REAL", "sale_price" to "REAL",
                "cost_price" to "REAL", "unit" to "TEXT", "min_qty" to "REAL",
                "unit2_name" to "TEXT", "unit2_factor" to "REAL", "unit2_price" to "REAL",
                // **قسم الصنف** (قرار مينا ٦ ديسمبر): حقل واحد على الصنف، وزراير أقسام في المخزون.
                "category" to "TEXT",
                "qty_delta" to "REAL", "qty_on_hand" to "REAL", "count_ms" to "INTEGER",
                "delta_after_count" to "REAL",
                // **إيقاف الصنف** (قرار مينا ٧ ديسمبر): نفس اسم حقل القديم (`stopped_at`)، فالصنف
                // الموقوف بيرجع موقوف من أي نسخة احتياطية قديمة. الفاضي = بيتباع.
                "stopped_at" to "TEXT",
            ),
            "stock_movements" to listOf(
                "product_id" to "TEXT", "warehouse_id" to "TEXT", "qty" to "REAL",
                "kind" to "TEXT", "created_at" to "TEXT", "created_ms" to "INTEGER",
            ),
            "activity_log" to listOf(
                "doc_id" to "TEXT", "doc_type" to "TEXT", "action" to "TEXT", "field" to "TEXT",
                "old_value" to "TEXT", "new_value" to "TEXT", "at_iso" to "TEXT",
                "at_ms" to "INTEGER", "who" to "TEXT",
            ),
            "price_lists" to listOf(
                "name" to "TEXT", "is_default" to "INTEGER DEFAULT 0", "created_ms" to "INTEGER",
            ),
            "price_list_prices" to listOf(
                "list_id" to "TEXT", "product_id" to "TEXT", "price" to "REAL",
            ),
            "scheduled_messages" to listOf(
                "party_id" to "TEXT", "party_name" to "TEXT", "phone" to "TEXT", "body" to "TEXT",
                "due_ms" to "INTEGER", "due_iso" to "TEXT", "status" to "TEXT",
                "created_ms" to "INTEGER", "sent_ms" to "INTEGER",
            ),
            "members" to listOf(
                "name" to "TEXT", "phone" to "TEXT", "role" to "TEXT",
                "locked" to "INTEGER DEFAULT 0", "created_ms" to "INTEGER",
                "code_salt" to "TEXT",
                // **كود الدخول بالهاش بس** (قرار مينا ١ يناير): مفيش نص صريح في القاعدة ولا في
                // النسخة الاحتياطية — اللي معاه الملف ما يقدرش يدخل كأي عضو.
                "code_hash" to "TEXT", "code_created_ms" to "INTEGER", "expires_ms" to "INTEGER",
            ),
        )
        for ((table, defs) in cols) {
            val existing = sql.query("PRAGMA table_info($table)")
                .mapNotNull { it.getOrNull(1) as? String }.toSet()
            if (existing.isEmpty()) continue
            for ((name, type) in defs) {
                if (name !in existing) sql.exec("ALTER TABLE $table ADD COLUMN $name $type")
            }
        }
    }

    /** الوظائف الأساسية بتتزرع مرة واحدة — `INSERT OR IGNORE` فما بتمسحش تعديلات المالك. */
    private fun seedRoles() {
        for (r in BUILT_IN_ROLES) {
            sql.exec(
                "INSERT OR IGNORE INTO roles(key, name, built_in, sort, created_ms) VALUES(?,?,1,?,?)",
                listOf(r.key, r.name, r.sort, System.currentTimeMillis()),
            )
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
            """CREATE TABLE IF NOT EXISTS item_chunk (
                invoice_id TEXT NOT NULL, seq INTEGER NOT NULL
            )""",
        )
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
                -- طبقة الرقم الواحد (نفس local-db.ts): أثر المستند على حساب طرفه،
                -- وهل هو النسخة المحتفظ بيها من مستند مكرر، والمفتاح الموحّد للطرف.
                party_effect REAL, effect_side TEXT,
                kept INTEGER DEFAULT 1, party_key TEXT, stock_applied INTEGER,
                updated_at TEXT, created_ms INTEGER,
                -- الباقي بعد السندات المربوطة بالفاتورة + نصيبها من السندات غير المربوطة (FIFO)،
                -- والمدفوع المعروض = الإجمالي - الأثر. نفس invoiceBalance/paid-shown.ts.
                remaining REAL, paid_shown REAL,
                -- الزيادة المدفوعة: بتتعرض كسطر، مش بتتدفن في صفر.
                overpaid REAL,
                -- سلسلة الحساب: الرصيد قبل المستند وبعده — بتتحسب مرة واحدة بترتيب الكشف.
                previous REAL, balance_after REAL,
                -- بلوك الحساب المحفوظ على الفاتورة وقت الحفظ (زي الويب): لو موجود بنقراه بدل ما نحسب.
                balance_block TEXT,
                ref_invoice_id TEXT, paid_parts TEXT, extra_charges_raw TEXT,
                -- مجموع البنود وعددها محسوبين مرة واحدة وقت الاستيراد: القايمة بتعرض إجمالي
                -- الفاتورة دايمًا، والفرق مع البنود بيتقال صريح بدل ما يتخم.
                lines_count INTEGER, lines_sum REAL,
                -- **ضريبة القيمة المضافة على المستند نفسه** (١ يناير ٢٠٢٧): النسبة والمبلغ
                -- وقت الحفظ. تغيير نسبة الشركة بعد كده ما بيغيّرش فاتورة قديمة ولا قرش.
                tax_rate REAL, tax_amount REAL,
                -- **عمولة المندوب**: المندوب اللي على المستند ونسبته ومبلغه الثابت وقت الحفظ،
                -- والعمولة المحسوبة منهم — متجمّدة على المستند، فتغيير نسبة المندوب بعد كده
                -- ما بيغيّرش فاتورة قديمة.
                rep_id TEXT, rep_name TEXT, commission_rate REAL, commission_fixed REAL, commission_amount REAL,
                footer_note TEXT,
                -- **نوع الطرف منسوخ على المستند** (١ يناير ٢٠٢٧): فلتر «عملاء/موردين» على مليون صف
                -- بيلف على الجدول كله لو اتحسب بـsubquery، وبالفهرس هنا بقت أول ٥٠ صف في ١ مللي.
                party_kind TEXT,
                -- **طريقة الدفع الأولى على المستند** (١ يناير ٢٠٢٧): منسوخة من `paid_parts` عشان
                -- فلتر «طريقة الدفع» يبقى على فهرس، مش `LIKE` على نص JSON بيمسح الجدول.
                pay_method TEXT
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS invoice_items (
                id TEXT PRIMARY KEY, invoice_id TEXT, product_id TEXT, product_name TEXT,
                unit TEXT, qty REAL, price REAL, total REAL, unit_cost REAL, unit_factor REAL,
                -- **تاريخ انتهاء البند** زي ما هو في الملف (اختياري). البند اللي مالوش تاريخ
                -- ما بيدخلش تنبيهات الانتهاء، وما بنخترعش تاريخ.
                expiry_date TEXT,
                -- **خصم السطر**: نوعه وقيمته والمبلغ اللي اتخصم فعلًا. البند اللي بلا خصم = NULL/صفر،
                -- ومجموعه زي ما هو بالحرف.
                discount_kind TEXT, discount_value REAL, discount_amount REAL,
                -- اسم عرض الكمية اللي اتطبق على السطر (لو جاء من عرض) — متجمّد زي السعر.
                promo_name TEXT,
                -- **توفير العرض** كما اتحسب لحظة تطبيقه — مستقل عن أي تعديل يدوي بعده.
                promo_saved REAL
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS parties (
                id TEXT PRIMARY KEY, kind TEXT, name TEXT, phone TEXT, opening_balance REAL,
                -- الرصيد النهائي = الافتتاحي + أثر كل مستند محتفظ بيه + أثر كل سند.
                -- بيتحسب مرة واحدة وقت الاستيراد، وكل شاشة بتقراه.
                balance REAL,
                -- **تاريخ الإضافة** (قرار مينا ١ يناير ٢٠٢٧): «الأحدث» في قايمة الأطراف.
                created_ms INTEGER,
                -- **مكان الطرف** (١ يناير ٢٠٢٧): نفس تسمية `visits` بالظبط (lat/lon) عشان
                -- الشاشتين وخريطة الزيارات يتكلموا نفس اللغة. فاضي = مفيش مكان محفوظ.
                lat REAL, lon REAL
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS payments (
                id TEXT PRIMARY KEY, party_type TEXT, party_id TEXT, amount REAL,
                method TEXT, created_at TEXT, invoice_id TEXT, cairo_day TEXT,
                direction TEXT, party_key TEXT, voucher_delta REAL, number TEXT, created_ms INTEGER
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS products (
                -- **alt_code**: رقم بديل للصنف — البحث بيلاقيه بالكود أو بالبديل.
                id TEXT PRIMARY KEY, name TEXT, code TEXT, alt_code TEXT, qty REAL, sale_price REAL, cost_price REAL,
                unit TEXT, min_qty REAL, unit2_name TEXT, unit2_factor REAL, unit2_price REAL,
                -- **مستويين كمان للوحدة** (كرتونة ← شدة ← باكت ← حبة): المعامل هنا **متراكم**
                -- من المستوى اللي تحته — ٣ شدة في الكرتونة، ١٠ باكت في الشدة، ٢٠ حبة في الباكت.
                -- الأصناف القديمة اللي عندها مستويين بس بتفضل زي ما هي (الأعمدة دي فاضية).
                unit3_name TEXT, unit3_factor REAL, unit3_price REAL,
                unit4_name TEXT, unit4_factor REAL, unit4_price REAL,
                -- **الباركود** خانة لوحدها، مش الكود: الكود رقم الصنف عند التاجر، والباركود اللي
                -- على العلبة وبيتقرا بالكاميرا. صنف ممكن يكون له الاتنين، وممكن ميكونش له باركود.
                barcode TEXT,
                -- الرصيد المعروض = المخزّن (qty) + صافي حركة المستندات اللي لسه ما اتطبقتش عليه.
                -- نفس قاعدة stock-onhand.ts في البرنامج الحالي.
                qty_delta REAL, qty_on_hand REAL, count_ms INTEGER, delta_after_count REAL,
                -- **تاريخ الإضافة** (قرار مينا ١ يناير ٢٠٢٧): «الأحدث» في قايمة الأصناف بيتقرا منه.
                created_ms INTEGER
            )"""
        )
        // المسح بالباركود بيقرا صنف واحد من بين كل الأصناف — الفهرس ده اللي بيخليها لحظة.
        // **فهرس الباركود** بيتعمل في `ensureAdditions` بعد ما العمود يتضاف — مش هنا،
        // لأن `createSchema` بتتنادى على قاعدة قديمة ممكن مايكونش فيها العمود لسه.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS stock_movements (
                id TEXT PRIMARY KEY, product_id TEXT, warehouse_id TEXT, qty REAL,
                kind TEXT, created_at TEXT, created_ms INTEGER
            )"""
        )
        sql.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
        // **سجل الحركة**: صف لكل حقل اتغيّر — مين، إمتى، والحقل، والقيمة قبل وبعد.
        // جوه المستند نفسه، مش قايمة عامة بتقول «تم التعديل» من غير تفاصيل.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS activity_log (
                id TEXT PRIMARY KEY, doc_id TEXT, doc_type TEXT, action TEXT, field TEXT,
                old_value TEXT, new_value TEXT, at_iso TEXT, at_ms INTEGER, who TEXT
            )"""
        )
        // **صور المستندات** (١ يناير ٢٠٢٧): القاعدة بتشيل **قايمة** بس (اسم الملف وحجمه)،
        // والصور نفسها ملفات على القرص — شوف `Photos`. الجدول بيتعمل هنا عشان النسخة
        // الاحتياطية والتحقق يشوفوه حتى لو الشاشة ما استعملتش الصور لسه.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS doc_photos (
                id TEXT PRIMARY KEY, doc_id TEXT, file TEXT, bytes INTEGER, created_ms INTEGER, created_by TEXT
            )"""
        )
        // **قوايم الأسعار**: نفس جدولين الملف (`price_lists` و`price_list_prices`) — قايمة باسم،
        // وسعر لكل صنف جواها. الفاتورة بتاخد سعر العميل من قايمته، والسعر اليدوي بيفضل زي ما هو.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS price_lists (
                id TEXT PRIMARY KEY, name TEXT, is_default INTEGER DEFAULT 0, created_ms INTEGER
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS price_list_prices (
                list_id TEXT, product_id TEXT, price REAL, PRIMARY KEY(list_id, product_id)
            )"""
        )
        // **عروض الكميات (شرايح سعرية)**: كل صنف له شرائح «من كمية» + «السعر» بالوحدة الصغرى.
        // الجدول ده مشتق من صف الصنف في `chunks` (`qty_tiers`) — النسخة الأصلية تفضل في الملف،
        // فالتصدير والاستيراد بياخدوها معاهم من غير جدول زيادة في النسخة الاحتياطية.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS product_qty_tiers (
                product_id TEXT NOT NULL, min_qty REAL NOT NULL, price REAL NOT NULL,
                PRIMARY KEY(product_id, min_qty)
            )"""
        )
        // **عروض الكميات** (نسبة/مبلغ/هدية) — نفس فكرة الجدول اللي فوق: مشتقة من صف الصنف.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS product_qty_offers (
                product_id TEXT NOT NULL, min_qty REAL NOT NULL, kind TEXT NOT NULL, value REAL NOT NULL,
                PRIMARY KEY(product_id, min_qty, kind)
            )"""
        )
        // **المناديب وعمولاتهم**: قايمة مستقلة (فيها نسبة ومبلغ ثابت لكل مندوب) وبتتحفظ في ملف
        // النسخة الاحتياطية زي قوايم الأسعار — فمش بتضيع مع الاستعادة.
        // **متكرر بقصد مع `ensureAdditions`** (مراجعة ١ يناير سألت عنه): ده بيعمل الجدول لقاعدة
        // **جديدة**، والتاني بيعمله لقاعدة **قديمة** الملف بتاعها مالوش الجدول. شيل واحد منهم
        // كسّر ٢٣ تست (قواعد بتتبني بـ`createSchema` بس). `IF NOT EXISTS` فالتكرار مش خطر.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS reps (
                id TEXT PRIMARY KEY, name TEXT, phone TEXT,
                commission_rate REAL DEFAULT 0, commission_fixed REAL DEFAULT 0, created_ms INTEGER
            )"""
        )
        // **الشركات** (قرار مينا ١ يناير ٢٠٢٧): كل شركة = كل حاجة منفصلة (أطراف · أصناف · فواتير ·
        // سندات · أرصدة · ترقيم). الشركة المزروعة `main` هي اللي كل الصفوف القديمة بتتختم بيها.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS companies (
                id TEXT PRIMARY KEY, name TEXT, address TEXT, phone TEXT, created_ms INTEGER
            )"""
        )
        // **رسائل واتساب مجدولة**: نص جاهز لطرف في وقت محدد. البرنامج بيفضل ينبّه في وقته،
        // والمستخدم بيدوس على الرسالة فتفتح واتساب بالنص — أندرويد ما بيسمحش لتطبيق يبعت
        // واتساب لوحده من غير واتساب بزنس.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS scheduled_messages (
                id TEXT PRIMARY KEY, party_id TEXT, party_name TEXT, phone TEXT, body TEXT,
                due_ms INTEGER, due_iso TEXT, status TEXT, created_ms INTEGER, sent_ms INTEGER
            )"""
        )
        // **الفريق**: الأعضاء وأدوارهم على الجهاز. القواعد نفسها في `Roles.kt` (منقولة من الويب).
        sql.exec(
            """CREATE TABLE IF NOT EXISTS members (
                id TEXT PRIMARY KEY, name TEXT, phone TEXT, role TEXT,
                locked INTEGER DEFAULT 0, created_ms INTEGER,
                code_hash TEXT, code_created_ms INTEGER, expires_ms INTEGER,
                -- **ملح الكود** (١ يناير ٢٠٢٧): الهش بقى PBKDF2-SHA256 بملح لكل عضو.
                -- الصفوف القديمة ملحها فاضي = هش SHA-256 قديم، وبتترقّى عند أول دخول ناجح.
                code_salt TEXT
            )"""
        )
        // **الوظائف**: الثمانية الأساسية + أي وظيفة يعملها المالك. `key` نص فمفيش migration.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS roles (
                key TEXT PRIMARY KEY, name TEXT NOT NULL,
                built_in INTEGER NOT NULL DEFAULT 0, sort INTEGER NOT NULL DEFAULT 0,
                created_ms INTEGER
            )"""
        )
        seedRoles()
        // **الصلاحيات**: صف لكل (نطاق · مرجع · مفتاح). `scope` = `role` أو `user`،
        // و`allowed` ١/٠. الصفوف دي هي اللي `StoreInfo.can` بيقراها.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS permissions (
                scope TEXT NOT NULL, ref TEXT NOT NULL, key TEXT NOT NULL,
                allowed INTEGER NOT NULL, updated_ms INTEGER,
                PRIMARY KEY (scope, ref, key)
            )"""
        )
        // **إعدادات البرنامج** (مفتاح/قيمة): رمز العملة وغيره. جدول لوحده، مش `meta`،
        // عشان يبقى إعداد بيقراه المستخدم مش حاجة داخلية للقاعدة.
        sql.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)")
        // **تعبئة حد الائتمان مرة واحدة**: صفوف الأطراف في الملف فيها `credit_limit`، والعمود
        // الجديد بيتعبّى منها مرة واحدة وبعد كده القراءة من العمود. العلامة بتمنع تكرار الشغل.
        if (meta("credit_backfill") != ADDITIONS) {
            backfillCreditLimits()
            putMeta("credit_backfill", ADDITIONS)
        }
        // **عروض الكميات**: جدول جديد على قاعدة موجودة — إنشاء بس، مفيش مسح ولا تغيير في أي صنف.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS product_qty_tiers (
                product_id TEXT NOT NULL, min_qty REAL NOT NULL, price REAL NOT NULL,
                PRIMARY KEY(product_id, min_qty)
            )"""
        )
        sql.exec(
            """CREATE TABLE IF NOT EXISTS product_qty_offers (
                product_id TEXT NOT NULL, min_qty REAL NOT NULL, kind TEXT NOT NULL, value REAL NOT NULL,
                PRIMARY KEY(product_id, min_qty, kind)
            )"""
        )
        // **المصروفات**: البند والمبلغ والملاحظة. بتتخصم في صافي الربح بس، **وما بتلمسش رصيد
        // أي طرف** — المصروف مش فاتورة ولا سند. نفس أعمدة جدول `expenses` في ملف النسخة.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS expenses (
                id TEXT PRIMARY KEY, description TEXT, category TEXT, amount REAL,
                created_at TEXT, cairo_day TEXT, created_ms INTEGER
            )"""
        )
        // **الأعمدة الأولى**: الجداول القديمة بتاخد الأعمدة الناقصة قبل بناء الفهارس.
        ensureColumns()
        ensureAdditions()
        sql.exec("CREATE INDEX IF NOT EXISTS item_chunk_inv ON item_chunk(invoice_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_page ON invoices(created_at DESC, number_tail DESC, id DESC)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_party ON invoices(party_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_key ON invoices(party_key)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_ident ON invoices(type, number)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_day ON invoices(cairo_day)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_line_inv ON invoice_items(invoice_id)")
        // **استعلام سعر الصنف**: بيدوّر على بنود صنف واحد جوه فواتير الشراء كلها.
        sql.exec("CREATE INDEX IF NOT EXISTS i_line_product ON invoice_items(product_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_pay_party ON payments(party_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_pay_key ON payments(party_key)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_mv_prod ON stock_movements(product_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_line_prod ON invoice_items(product_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_log_doc ON activity_log(doc_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_plp_list ON price_list_prices(list_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_sched_due ON scheduled_messages(due_ms)")
    }

    /**
     * **جدول تجميع الأصناف اليومي** (`daily_product`) — **مشتق مش مصدر حقيقة**.
     * القراءة منه بس لو `daily_product_ready = 1`؛ غير كده التقرير بيرجع للخام.
     */
    fun dailyProductsReady(): Boolean = meta("daily_product_ready") == "1"

    /** نفس فحص [partyDayStale] لجدول `daily_product`. */
    fun dailyProductStale(from: String, to: String): Boolean = staleDerived("daily_product", ::invalidateDailyProducts)

    /**
     * **الجدول المشتق بايت؟** العلامة `ready` بتتحط وقت البناء على القاعدة اللي موجودة ساعتها.
     * قاعدة جديدة بتتبني فاضية (علامة = ١)، وأي كتابة بعدها من غير الخطاف (استيراد مباشر ·
     * بيانات اختبار · SQL خارج الـstore) بتسيب الجدول فاضي للأبد: التقرير بيقرا منه ويرجّع
     * صفر صفوف بدل الأرقام. الفحص: الجدول **فاضي خالص** والدنيا فيها فواتير ⇒ بايت، العلامة
     * تتلغى والتقرير يرجع للحساب الخام (نفس اللي كان شغال قبل الجدول، فالناتج متطابق).
     *
     * مش بنسأل عن الفترة: الجدول بيحتفظ بصفوف `due > 0` بس، ففترة مدفوعة بالكامل مش «بايتة».
     */
    private fun staleDerived(table: String, invalidate: () -> Unit): Boolean {
        val derived = try {
            sql.query("SELECT 1 FROM $table LIMIT 1").isNotEmpty()
        } catch (e: Throwable) {
            return true
        }
        if (derived) return false
        val raw = try {
            sql.query("SELECT 1 FROM invoices LIMIT 1").isNotEmpty()
        } catch (e: Throwable) {
            return true
        }
        if (raw) invalidate()
        return raw
    }

    fun invalidateDailyProducts() {
        putMeta("daily_product_ready", "0")
    }

    /** **تحديث الجدول المشتق لأيام محددة** — جوه معاملة الحفظ/التعديل/الحذف. */
    fun refreshDailyProducts(days: Collection<String>) {
        if (!dailyProductsReady()) return
        for (d in days.distinct()) {
            if (d.isBlank()) continue
            sql.exec("DELETE FROM daily_product WHERE cairo_day = ?", listOf(d))
            sql.exec(
                """INSERT INTO daily_product(cairo_day, product_id, qty, total, cost)
                   SELECT i.cairo_day, COALESCE(t.product_id,''),
                          COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.qty * COALESCE(t.unit_factor,1)
                                            WHEN i.type = 'sale_return' THEN -t.qty * COALESCE(t.unit_factor,1)
                                            ELSE 0 END),0),
                          COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.total
                                            WHEN i.type = 'sale_return' THEN -t.total ELSE 0 END),0),
                          COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.qty * COALESCE(t.unit_cost,0)
                                            WHEN i.type = 'sale_return' THEN -t.qty * COALESCE(t.unit_cost,0)
                                            ELSE 0 END),0)
                   FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
                   WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day = ?
                     AND i.type IN ('cash_sale','credit_sale','sale_return')
                   GROUP BY i.cairo_day, COALESCE(t.product_id,'')""",
                listOf(d),
            )
        }
    }

    fun rebuildDailyProducts() {
        invalidateDailyProducts()
        sql.exec(
            """CREATE TABLE IF NOT EXISTS daily_product (
                cairo_day TEXT NOT NULL, product_id TEXT NOT NULL,
                qty REAL, total REAL, cost REAL, PRIMARY KEY(cairo_day, product_id)
            )""",
        )
        sql.transaction {
            sql.exec("DELETE FROM daily_product")
            sql.exec(
                """INSERT INTO daily_product(cairo_day, product_id, qty, total, cost)
                   SELECT i.cairo_day, COALESCE(t.product_id,''),
                          COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.qty * COALESCE(t.unit_factor,1)
                                            WHEN i.type = 'sale_return' THEN -t.qty * COALESCE(t.unit_factor,1)
                                            ELSE 0 END),0),
                          COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.total
                                            WHEN i.type = 'sale_return' THEN -t.total ELSE 0 END),0),
                          COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.qty * COALESCE(t.unit_cost,0)
                                            WHEN i.type = 'sale_return' THEN -t.qty * COALESCE(t.unit_cost,0)
                                            ELSE 0 END),0)
                   FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
                   WHERE COALESCE(i.kept,1) = 1 AND i.type IN ('cash_sale','credit_sale','sale_return')
                     AND i.cairo_day IS NOT NULL AND TRIM(i.cairo_day) <> ''
                   GROUP BY i.cairo_day, COALESCE(t.product_id,'')""",
            )
        }
        putMeta("daily_product_ready", "1")
    }

    fun dailyProductRows(from: String, to: String): List<List<Any?>> = sql.query(
        """SELECT d.cairo_day, d.product_id, COALESCE(MAX(p.name), d.product_id, ''),
                  COALESCE(SUM(d.qty),0), COALESCE(SUM(d.total),0), COALESCE(SUM(d.cost),0)
           FROM daily_product d LEFT JOIN products p ON p.id = d.product_id
           WHERE d.cairo_day >= ? AND d.cairo_day <= ?
           GROUP BY d.cairo_day, d.product_id""",
        listOf(from, to),
    )

    // ---------------------------------------------------------------- أعمار الديون المشتقة

    /**
     * **جدول أعمار الديون المشتق** (`party_day`): متبقي كل طرف في كل يوم.
     *
     * **مفتاح التحديث هو الطرف مش اليوم**: السند بيوزّع المدفوع FIFO على كل فواتير الطرف،
     * فحفظ سند بيغيّر `remaining` على أيام تانية خالص. عشان كده أي طرف بيتأثر بيتعاد حسابه
     * بالكامل من الخام جوه نفس المعاملة.
     */
    fun partyDayReady(): Boolean = meta("party_day_ready") == "1"

    /**
     * **الجدول المشتق بايت؟** العلامة `ready` بتتحط وقت البناء، وأي مسار بيكتب فواتير من غير
     * الخطاف (استيراد مباشر · بيانات اختبار · SQL خارج الـstore) بيسيب الجدول ناقص من غير ما
     * يبلّغ. الفحص هنا رخيص (فهرسين، `LIMIT 1`): فيه فواتير في الفترة والجدول مفيهوش ولا صف
     * ⇒ يبقى بايت، والتقرير يرجع للحساب الخام بدل ما يطلع ناقص أو `null`.
     */
    fun partyDayStale(from: String, to: String): Boolean = staleDerived("party_day", ::invalidatePartyDay)

    fun invalidatePartyDay() {
        putMeta("party_day_ready", "0")
    }

    /** نفس حساب التقرير بالحرف: `remaining` لو محسوب، وإلا الإجمالي ناقص المدفوع (موجب بس). */
    private fun dueExpr(): String =
        "CASE WHEN COALESCE(i.remaining,-1) >= 0 THEN COALESCE(i.remaining,0) " +
            "ELSE (CASE WHEN COALESCE(i.total,0) - COALESCE(i.paid,0) > 0 THEN COALESCE(i.total,0) - COALESCE(i.paid,0) ELSE 0 END) END"

    private val partyDayInsert: String
        get() = """INSERT INTO party_day(party_key, party_name, cairo_day, side, due)
                   SELECT pid, nm, day, side, COALESCE(SUM(due),0) FROM (
                     SELECT COALESCE(i.party_key, i.party_id, '') AS pid,
                            COALESCE(i.party_name, p.name, '') AS nm,
                            i.cairo_day AS day,
                            CASE WHEN i.type IN ('cash_sale','credit_sale') THEN 'customer' ELSE 'supplier' END AS side,
                            """ + dueExpr() + """ AS due
                     FROM invoices i LEFT JOIN parties p ON p.id = COALESCE(i.party_key, i.party_id)
                     WHERE COALESCE(i.kept,1) = 1 AND i.type IN ('cash_sale','credit_sale','purchase')
                       AND COALESCE(i.party_key, i.party_id, '') = ?
                       AND i.cairo_day IS NOT NULL AND TRIM(i.cairo_day) <> ''
                   ) WHERE due > 0.004
                   GROUP BY pid, nm, day, side"""

    /** **إعادة حساب طرف واحد** (كل أيامه) — بيتنادى جوه معاملة الحفظ/التعديل/الحذف. */
    fun refreshPartyDayFor(partyKeys: Collection<String>) {
        if (!partyDayReady()) return
        for (k in partyKeys.distinct()) {
            if (k.isBlank()) continue
            sql.exec("DELETE FROM party_day WHERE party_key = ?", listOf(k))
            sql.exec(partyDayInsert, listOf(k))
        }
    }

    fun rebuildPartyDay() {
        invalidatePartyDay()
        sql.exec(
            """CREATE TABLE IF NOT EXISTS party_day (
                party_key TEXT NOT NULL, party_name TEXT NOT NULL, cairo_day TEXT NOT NULL,
                side TEXT NOT NULL, due REAL, PRIMARY KEY(party_key, party_name, cairo_day, side)
            )""",
        )
        sql.transaction {
            sql.exec("DELETE FROM party_day")
            sql.exec(
                """INSERT INTO party_day(party_key, party_name, cairo_day, side, due)
                   SELECT pid, nm, day, side, COALESCE(SUM(due),0) FROM (
                     SELECT COALESCE(i.party_key, i.party_id, '') AS pid,
                            COALESCE(i.party_name, p.name, '') AS nm,
                            i.cairo_day AS day,
                            CASE WHEN i.type IN ('cash_sale','credit_sale') THEN 'customer' ELSE 'supplier' END AS side,
                            """ + dueExpr() + """ AS due
                     FROM invoices i LEFT JOIN parties p ON p.id = COALESCE(i.party_key, i.party_id)
                     WHERE COALESCE(i.kept,1) = 1 AND i.type IN ('cash_sale','credit_sale','purchase')
                       -- **صف من غير يوم ما ينفعش يتحسب في يوم** (٢ يناير ٢٠٢٧): كان بيرمي
                       -- `NOT NULL constraint failed: party_day.cairo_day` ويوقّع الترقية كلها.
                       AND i.cairo_day IS NOT NULL AND TRIM(i.cairo_day) <> ''
                   ) WHERE due > 0.004
                   GROUP BY pid, nm, day, side""",
            )
        }
        putMeta("party_day_ready", "1")
    }

    fun partyDayRows(from: String, to: String, side: String): List<List<Any?>> = sql.query(
        """SELECT party_key, party_name, cairo_day, COALESCE(due,0)
           FROM party_day WHERE cairo_day >= ? AND cairo_day <= ? AND side = ?""",
        listOf(from, to, side),
    )

    /**
     * **إضافات الشكل على قاعدة موجودة** — من غير مسح ولا إعادة استيراد:
     * مستويات الوحدة ٣ و٤ في `products` وجدول `settings`.
     *
     * مينا على تليفونه عنده قاعدة كاملة؛ رفع `SCHEMA_VERSION` كان معناه مسحها واستيراد تاني.
     * فالإضافة بتتحط مرة واحدة (علامة في `meta`) وكل البيانات القديمة تفضل زي ما هي.
     */
    fun ensureAdditions() {
        // **الأعمدة بتتأكد في كل فتح** (١ يناير ٢٠٢٧ — عيب P0): `ensureColumns` كانت بتتنفّذ جوه
        // `migrate`/`createSchema` بس. قاعدة قديمة أو مستوردة `schemaReady` بتاعتها true، فمش
        // بتترقّى، وتفضل ناقصة عمود (زي `created_by`) و**الحفظ يرمي استثناء** على بيانات المستخدم.
        // الدالة دي بتقرا `PRAGMA table_info` وبتضيف الناقص بس، فتكلفتها بسيطة وآمنة التكرار.
        ensureColumns()
        // **سطر «وفّرت» في الفواتير القديمة** (ob-111b) — قبل بوابة `additions_verified`
        // عشان القواعد اللي عدّت البوابة خلاص تاخد التعبئة برضه.
        backfillPromoSaved()
        // **الصفوف القديمة بتاخد شركة `main`** قبل أي فلتر مساواة مباشرة.
        backfillCompanyIds()
        // **`kept` الفاضي يبقى ١** — والفلتر بقى `kept = 1` مساواة مباشرة عشان الفهرسة.
        backfillKept()
        // **سطور الاستيراد القديمة تتشال مرة واحدة** — كانت ٤٠٠ ألف صف على ٣٠٠ ألف فاتورة.
        pruneImportLog()
        // **عدّاد الترقيم بيتنقل للشركة** (١ يناير ٢٠٢٧): المفتاح بقى `doc_counter:<company>`.
        migrateDocCounter()
        // **مرة واحدة لكل إصدار — مش كل فتحة** (١ يناير ٢٠٢٧): العلامة القديمة `schema_additions`
        // كانت بتتحط وقت `createSchema` فمكانت بتمنع أي حاجة، وكان كل فتح بيعمل ~٢٥ `CREATE INDEX`
        // + `ANALYZE` على القاعدة كلها (٥٦ مللي على ١٠ آلاف فاتورة، ودقايق على مليون).
        // العلامة الجديدة `additions_verified` بتتحط بعد أول تنفيذ ناجح، والفتحات بعدها بتقرا صف واحد.
        val verified = try {
            sql.query("SELECT value FROM meta WHERE key = 'additions_verified'").firstOrNull()?.get(0) as? String
        } catch (ignored: Throwable) {
            null
        }
        if (verified == ADDITIONS) {
            // **العلامة لوحدها مش كفاية**: قاعدة قديمة ممكن يكون فيها العلامة وناقصة عمود أو جدول
            // (زي ما اختبار الترقية بيحاكي). قراءتين رخيصين بيثبتوا إن الشكل كامل فعلًا.
            // **العلامة ما تتوثقش غير لو الأعمدة موجودة فعلًا** (P0): قبل كده كان بيتأكد من
            // عمودين بس، فقاعدة ناقصة `created_by` كانت بتعدّي والعلامة بتتحط وهي ناقصة.
            val shapeOk = try {
                sql.query("SELECT alt_code, created_ms FROM products LIMIT 1", emptyList())
                sql.query("SELECT 1 FROM reps LIMIT 1", emptyList())
                // **مش بنسأل عن أعمدة كوميتات تانية** (P0 عكسي، ١ يناير): `company_id` بيتضاف
                // في كوميت الشركات؛ لو الباتشات اتدفعت بترتيب مختلف كان الفحص بيفشل كل مرة
                // ويفتح بلوك الإضافات الكامل (~٢٥ فهرس + ANALYZE) في كل فتحة.
                sql.query("SELECT created_by FROM invoices LIMIT 1", emptyList())
                // **الجداول المشتقة نفسها** (٢ يناير): قاعدة اتوثقت بـ١١ من نسخة قبل ما `party_day`
                // و`daily_product` يتضافوا عمرها ما كانت هتبنيهم — العلامة مطابقة وفحص الأعمدة
                // مش بيسأل عن الجداول، فأعمار الديون تفضل على المسار الخام (١٫٤–٢٫٥ ثانية عند مليون).
                // الاتنين مع بعض: الفحص يشوف الجداول، ورقم الإصدار بيتغيّر عشان أي قاعدة قديمة تعدّي مرة.
                sql.query("SELECT 1 FROM party_day LIMIT 1", emptyList())
                sql.query("SELECT 1 FROM daily_product LIMIT 1", emptyList())
                true
            } catch (ignored: Throwable) {
                false
            }
            if (shapeOk) {
                // **الشغل الرخيص بتاع الفتحة بيفضل شغال**: `syncSideProjections` استعلام بصمة واحد،
                // مش ٢٥ CREATE INDEX ولا ANALYZE. **مش جوه الترقية** (معاملة ابنة بتوقّعها).
                if (!inMigration) syncSideProjections()
                return
            }
        }
        // **جدول المندوبين** — القواعد القديمة اللي ملفها مالوش الجدول بتاخده من هنا.
        // **متكرر بقصد مع `createSchema`**: ده للقديم وذاك للجديد، و`IF NOT EXISTS` فالتكرار مش خطر.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS reps (
                id TEXT PRIMARY KEY, name TEXT, phone TEXT,
                commission_rate REAL DEFAULT 0, commission_fixed REAL DEFAULT 0, created_ms INTEGER
            )"""
        )
        // **مش بنعتمد على العلامة لوحدها**: العلامة بتتحط وقت `createSchema`، وممكن جدول يكون
        // لسه ناقص عمود (قاعدة قديمة أو جدول اتبني بشكل أقدم). كل الأوامر تحت آمنة التكرار —
        // الـALTER بيفشل لو العمود موجود (وبنمسكه)، والفهارس `IF NOT EXISTS`.
        for (alter in listOf(
            // **تاريخ الإضافة** على قاعدة قديمة: «الأحدث» في الأصناف والأطراف.
            "ALTER TABLE products ADD COLUMN created_ms INTEGER",
            "ALTER TABLE parties ADD COLUMN created_ms INTEGER",
            "ALTER TABLE invoices ADD COLUMN party_kind TEXT",
            "ALTER TABLE invoices ADD COLUMN pay_method TEXT",
            "ALTER TABLE products ADD COLUMN unit3_name TEXT",
            "ALTER TABLE products ADD COLUMN unit3_factor REAL",
            "ALTER TABLE products ADD COLUMN unit3_price REAL",
            "ALTER TABLE products ADD COLUMN unit4_name TEXT",
            "ALTER TABLE products ADD COLUMN unit4_factor REAL",
            "ALTER TABLE products ADD COLUMN unit4_price REAL",
            "ALTER TABLE products ADD COLUMN barcode TEXT",
            // **الرقم البديل للصنف** (البحث بيلاقي الصنف بالكود أو بالبديل).
            "ALTER TABLE products ADD COLUMN alt_code TEXT",
            // **عمولة المندوب على المستند** — أعمدة جديدة على الفواتير، متجمّدة وقت الحفظ.
            "ALTER TABLE invoices ADD COLUMN rep_id TEXT",
            "ALTER TABLE invoices ADD COLUMN rep_name TEXT",
            "ALTER TABLE invoices ADD COLUMN commission_rate REAL",
            "ALTER TABLE invoices ADD COLUMN commission_fixed REAL",
            "ALTER TABLE invoices ADD COLUMN commission_amount REAL",
            // **حد الائتمان على الطرف** (١ يناير ٢٠٢٧): عمود إضافي، والقيمة اللي في الملف بتتعبّى
            // مرة واحدة تحت — القراءة بعد كده من العمود بس.
            "ALTER TABLE parties ADD COLUMN credit_limit REAL",
            // **ختم التعديل للمزامنة** (٢ يناير ٢٠٢٧): الطرف والصنف كانوا بلا أي ختم تعديل (بس
            // تاريخ الإضافة)، فدمج نسختين من جهازين مش عارف مين الأحدث. الختم بيتكتب مع كل
            // حفظ/تعديل، وبيتصدّر في صف الملف مع باقي الحقول.
            "ALTER TABLE parties ADD COLUMN updated_ms INTEGER",
            "ALTER TABLE products ADD COLUMN updated_ms INTEGER",
            // **عمودَي الضريبة** (١ يناير ٢٠٢٧): بتتضاف على قاعدة مينا الموجودة من غير مسح.
            // المستند القديم اللي مالوش عمود = صفر، فورقه وأرقامه زي ما هو بالحرف.
            "ALTER TABLE invoices ADD COLUMN tax_rate REAL",
            "ALTER TABLE invoices ADD COLUMN tax_amount REAL",
            "ALTER TABLE invoices ADD COLUMN footer_note TEXT",
        )) {
            // العمود موجود خلاص (قاعدة جديدة) — مش خطأ.
            try { sql.exec(alter) } catch (ignored: Throwable) {}
        }
        sql.exec("CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)")
        // **المصروفات على قاعدة موجودة**: الجدول بيتضاف من غير رفع رقم شكل القاعدة — مفيش مسح
        // ولا إعادة استيراد، والبيانات اللي على التليفون تفضل زي ما هي.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS expenses (
                id TEXT PRIMARY KEY, description TEXT, category TEXT, amount REAL,
                created_at TEXT, cairo_day TEXT, created_ms INTEGER
            )"""
        )
        sql.exec("CREATE INDEX IF NOT EXISTS i_exp_day ON expenses(cairo_day)")
        // **فهرس رقم المستند**: `nextInvoiceNumber` كان بيمسح الجدول كله مرتين في كل حفظ.
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_type_tail ON invoices(type, number_tail)")
        // **فهرس آخر أرقام الرقم**: البحث برقم فاتورة بقى مدى على الفهرس بدل مسح الجدول.
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_tail ON invoices(number_tail)")
        // **فهارس الفلترة والترتيب**: أي عمود بيتفلتر بيه أو بيترتب بيه لازم يبقى عليه فهرس،
        // وإلا المليون صف بتتمسح في كل مرة.
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_total ON invoices(total)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_remaining ON invoices(remaining)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_name ON invoices(party_name)")
        // **(cairo_day, ...)**: الفلتر المركّب بيبدأ من التاريخ. الفهرس القديم (remaining, cairo_day)
        // كان بيخلي المخطّط يقرا كل اللي عليه فلوس (أغلب المليون) قبل ما يفلتر بالتاريخ.
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_day_rem ON invoices(cairo_day, remaining)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_day_type ON invoices(cairo_day, type)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_party_day ON invoices(party_id, cairo_day)")
        // **فلتر الطرف بالترتيب الافتراضي (الأحدث)** — من غير الفهرس ده SQLite بتجيب كل فواتير
        // الطرف (١١ ألف) وترتّبها كل مرة، وأول فتح على مليون فاتورة بيعدّي الـ٣٠٠ مللي.
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_party_created ON invoices(party_id, created_at DESC, number_tail DESC, id DESC)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_pay_day ON payments(cairo_day)")
        // **ترتيب السندات بالأحدث**: من غير الفهرس ده كل قايمة سندات بتعمل مسح وفرز للجدول كله.
        sql.exec("CREATE INDEX IF NOT EXISTS i_pay_created ON payments(created_ms DESC)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_pay_amount ON payments(amount)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_party_name ON parties(name)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_party_kind_name ON parties(kind, name)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_prod_name ON products(name)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_party_balance ON parties(balance)")
        // **فهرس الباركود**: المسح بالكاميرا بيدور على الصنف بالباركود في كل صنف.
        sql.exec("CREATE INDEX IF NOT EXISTS i_prod_barcode ON products(barcode)")
        // **فهرس بحث الأصناف** (١ يناير ٢٠٢٧): بيتبني مرة واحدة، والفتحات بعده بتقرا صف واحد.
        try { ensureItemIndex() } catch (ignored: Throwable) {}
        // **الشركات**: الجدول + الشركة المزروعة + عمود `company_id` على الجداول، وختم كل صف قديم
        // بيها عشان مفيش صف يتيم (قرار مينا ١ يناير ٢٠٢٧). كله آمن التكرار.
        sql.exec(
            """CREATE TABLE IF NOT EXISTS companies (
                id TEXT PRIMARY KEY, name TEXT, address TEXT, phone TEXT, created_ms INTEGER
            )"""
        )
        sql.exec(
            """INSERT INTO companies(id, name, address, phone, created_ms)
               SELECT 'main', COALESCE((SELECT value FROM settings WHERE key = 'store_name'), 'شركتي'), '', '', 0
               WHERE NOT EXISTS (SELECT 1 FROM companies)"""
        )
        for (t in listOf(
            "invoices", "payments", "parties", "customers", "suppliers", "products", "price_lists",
            "expenses", "cheques", "custody", "stock_movements", "activity_log",
        )) {
            try {
                // **الافتراضي `main`**: أي كتابة ما بتحددش الشركة بتقع في الأولى — مفيش صف يتيم.
                sql.exec("ALTER TABLE " + t + " ADD COLUMN company_id TEXT DEFAULT 'main'")
            } catch (ignored: Throwable) {
            }
            try {
                sql.exec("UPDATE " + t + " SET company_id = 'main' WHERE company_id IS NULL OR company_id = ''")
            } catch (ignored: Throwable) {
            }
        }
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_company ON invoices(company_id, created_at DESC)")
        // **فهرس العدّاد**: `kept` كان `COALESCE` فالفهرس ده مكانش بيتستخدم خالص.
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_company_kept ON invoices(company_id, kept)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_party_company ON parties(company_id)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_prod_company ON products(company_id)")
        // **فهرس نوع الطرف بالترتيب الافتراضي**: من غيره فلتر «عملاء» بيفرز ٨٩٪ من الجدول.
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_kind_created ON invoices(party_kind, created_at DESC, number_tail DESC, id DESC)")
        sql.exec("CREATE INDEX IF NOT EXISTS i_inv_method_created ON invoices(pay_method, created_at DESC, number_tail DESC, id DESC)")
        // **تعبئة طريقة الدفع للصفوف القديمة** — من `paid_parts` (JSON). لو SQLite من غير JSON1
        // الأمر بيفشل بهدوء والفلتر بيرجع للـLIKE على النص.
        try {
            sql.exec("UPDATE invoices SET pay_method = json_extract(paid_parts, '\$[0].method') WHERE pay_method IS NULL AND paid_parts IS NOT NULL")
        } catch (ignored: Throwable) {
        }
        // **تعبئة نوع الطرف للصفوف القديمة** — مرة واحدة وقت الترقية (بره مسار الفتح العادي).
        try {
            sql.exec("UPDATE invoices SET party_kind = (SELECT kind FROM parties p WHERE p.id = invoices.party_id) WHERE party_kind IS NULL")
        } catch (ignored: Throwable) {
        }
        // **إحصائيات للمخطّط**: من غيرها SQLite بيفتكر إن `type` فلتر قوي (بدون أرقام) فيبدأ
        // من فهرس النوع ويمسح ٨٠٠ ألف صف بدل ما يبدأ من مدى التاريخ. ANALYZE مرة واحدة.
        try { sql.exec("ANALYZE") } catch (ignored: Throwable) {}
        putMeta("schema_additions", ADDITIONS)
        // **الجداول المشتقة والمساندة مش جوه معاملة الترقية** (٢ يناير ٢٠٢٧): كل واحدة بتفتح
        // معاملة، وفشلها بيرجّع الترقية كلها بصمت على أندرويد. `migrate()` بيعملهم بعد المعاملة
        // بـ`rebuildDerivedAfterMigration` (من غير بلع للأخطاء).
        if (!inMigration) {
            // قاعدة موجودة بالفعل: الجداول الجديدة بتتبني وتتزامن مع كل فتحة (استعلام بصمة رخيص).
            syncSideProjections()
            // وبعد أول تنفيذ كامل، العلامة بتخلي الفتحات الجاية تتخطى الـ٢٥ فهرس والـANALYZE.
            try {
                if (!dailyProductsReady()) rebuildDailyProducts()
            } catch (ignored: Throwable) {
                invalidateDailyProducts()
            }
            try {
                if (!partyDayReady()) rebuildPartyDay()
            } catch (ignored: Throwable) {
                invalidatePartyDay()
            }
        }
        putMeta("additions_verified", ADDITIONS)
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
    /**
     * **استيراد على قاعدة فاضية** (قاعدة المرحلة): نفس القراءة بالظبط من غير أي مسح.
     * بيستخدمه الاستيراد الآمن اللي بيعمل قاعدة جديدة وبيبدّلها مرة واحدة.
     */
    fun importInto(
        input: InputStream,
        onProgress: (ImportProgress) -> Unit = {},
        shouldCancel: () -> Boolean = { false },
    ): ImportStats = parse(input, clear = false, onProgress = onProgress, shouldCancel = shouldCancel)

    /** الاستيراد القديم: بيمسح القاعدة الحالية في نفس المعاملة. باقي للاختبارات والأدوات. */
    fun importBackup(input: InputStream, onProgress: (String) -> Unit = {}): ImportStats =
        parse(input, clear = true, onProgress = { onProgress(it.line) }, shouldCancel = { false })

    /**
     * **استيراد ملف «احفظ الفواتير»** (SQLite بأربع جداول): بيحوّله لنسخة بصيغة نسختنا الاحتياطية
     * ويدخّلها من [importBackup] نفسه — نفس المسار المُختبر، والتصدير بعد كده بيشتغل.
     *
     * بعد الدخول: كل طرف رصيده في الملف (`due_amount`) مش مساوي رصيد مستنداته بياخد سند تسوية
     * باسم [Hafez.OPENING_DOC] — ظاهر في كشف الحساب والسجل، مش مدسوس.
     */
    fun importHafez(
        source: HafezSource,
        tempFile: java.io.File,
        onProgress: (String) -> Unit = {},
    ): ImportStats {
        val plan = Hafez.convert(source, tempFile)
        onProgress("احفظ الفواتير: ${plan.invoices} فاتورة · ${plan.payments} سند · ${plan.parties} طرف")
        val stats = java.io.FileInputStream(tempFile).use { importBackup(it, onProgress) }
        val adjusted = reconcileHafez(plan)
        if (adjusted.isNotEmpty()) onProgress("سند تسوية لـ${adjusted.size} طرف عشان الرصيد يساوي الملف")
        return stats
    }

    /** فرق الرصيد اللي اتكتب على الطرف كرصيد افتتاحي — بالاسم والمبلغ، الأكبر الأول. */
    data class OpeningAdjustment(val partyId: String, val name: String, val amount: Double, val direction: String)

    /**
     * **تسوية رصيد كل طرف مع `due_amount`**: الفرق بيتكتب في `opening_balance` بتاع الطرف —
     * رصيد افتتاحي عادي، بيظهر أول سطر في كشفه وبيدخل في مجموعه، مش مستندات على كشوفه.
     */
    fun reconcileHafez(plan: Hafez.Plan): List<OpeningAdjustment> {
        val out = ArrayList<OpeningAdjustment>()
        sql.transaction {
            for ((pid, due) in plan.dues) {
                val r = sql.query(
                    "SELECT COALESCE(balance,0), COALESCE(name,''), COALESCE(opening_balance,0) FROM parties WHERE id = ? LIMIT 1",
                    listOf(pid),
                ).firstOrNull() ?: continue
                val bal = (r[0] as? Number)?.toDouble() ?: 0.0
                val diff = Money.round2(due - bal)
                if (Math.abs(diff) <= 0.004) continue
                val opening = Money.round2(((r[2] as? Number)?.toDouble() ?: 0.0) + diff)
                sql.exec("UPDATE parties SET opening_balance = ? WHERE id = ?", listOf(opening, pid))
                // **الصف في الملف بيتكتب كمان** (عيب ١٠): قبل كده كان بيتكتب في جدول العرض بس،
                // فالتصدير بيقرا من `chunks` وتطلع النسخة بأرصدة افتتاحية صفر.
                writePartyOpeningToFile(pid, opening)
                out.add(OpeningAdjustment(pid, r[1] as? String ?: "", Math.abs(diff), if (diff < 0) "out" else "in"))
            }
            derivedSafe()
            writeImportCheck()
            for (a in out) {
                logAdd(
                    "party-" + a.partyId, "party", Hafez.OPENING_DOC, "opening_balance", null,
                    Paper.money(a.amount) + (if (a.direction == "out") " (علينا)" else " (لنا)"),
                )
            }
        }
        return out.sortedByDescending { it.amount }
    }

    data class ImportProgress(
        val table: String,
        val rows: Int,
        val invoices: Int,
        val items: Int,
        val percent: Int,
        val line: String,
    )

    private fun parse(
        input: InputStream,
        clear: Boolean,
        onProgress: (ImportProgress) -> Unit,
        shouldCancel: () -> Boolean,
    ): ImportStats {
        val started = System.currentTimeMillis()
        var tables = 0
        var rows = 0
        var invoices = 0
        var items = 0
        var payments = 0
        val order = ArrayList<String>()
        // **عدّاد السطور المكرّرة واللي بلا معرّف** (٢ يناير ٢٠٢٧): التقرير كان بيقول «استيراد
        // ناقص — invoice_items: الملف 54702 · القاعدة 54628» والمستخدم مش عارف السبب. السبب
        // الحقيقي إن `invoice_items.id` هو PRIMARY KEY والكتابة `INSERT OR REPLACE`، فسطرين
        // بنفس المعرّف بيبقوا سطر، والسطر اللي بلا `id` بيتخطى. العدّاد ده بيخلي التقرير يقول
        // السبب بدل ما يرمي رقم على المستخدم.
        val dupIds = HashMap<String, Int>()
        val idlessRows = HashMap<String, Int>()
        val seenIds = HashMap<String, HashSet<String>>()

        sql.transaction {
            if (clear) {
                for (t in listOf("chunks", "invoice_raw", "item_chunk", "invoices", "invoice_items", "parties", "payments", "products", "reps", "expenses", "meta")) {
                    sql.exec("DELETE FROM $t")
                }
            }
            // **سجل الاستيراد بيتكتب من جديد** (١ يناير ٢٠٢٧): الاستيراد استبدال كامل للقاعدة،
            // فصفوف «مستورد» القديمة بقت بتاعة مستندات اتشالت — بنشيلها قبل ما نكتب الجديدة.
            sql.exec("DELETE FROM activity_log WHERE action = ?", listOf(IMPORT_ACTION))
            // **سطر الملخّص بيتشال كمان**: الاستيراد استبدال كامل، وسطر الملخّص بيتكتب من جديد
            // في آخر الاستيراد. قبل كده كان بيفضل، فإعادة الاستيراد كانت بتضاعفه (١ إلى ٢) —
            // `ImportLogTest` و`BackupRoundTripTest` كانوا بيسقطوا على كده.
            sql.exec("DELETE FROM activity_log WHERE action = ?", listOf(IMPORT_SUMMARY_ACTION))
            // **سقف حجم بعد فك الضغط** (١ يناير ٢٠٢٧): ملف gzip صغير بيفك لجيجابايتات ويوقّف
            // التليفون. العدّاد بيقطع القراءة برسالة بدل ما الرام تخلص.
            GZIPInputStream(input, 1 shl 16).use { gz ->
                val j = JsonIn(
                    InputStreamReader(
                        com.almandoub.nativeapp.backup.LimitedInputStream(
                            gz,
                            com.almandoub.nativeapp.backup.BackupLimits.MAX_PLAIN_BYTES,
                            "النسخة بعد فك الضغط",
                        ),
                        Charsets.UTF_8,
                    ),
                )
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
                        if (name == "invoice_items") {
                            val inv = row.optString("invoice_id", "")
                            if (inv.isNotEmpty()) sql.exec(
                                "INSERT INTO item_chunk(invoice_id, seq) VALUES(?,?)",
                                listOf(inv, chunkNo),
                            )
                        }
                        // **السطور اللي مش هتتكتب كلها**: مكرّرة بنفس المعرّف، أو بلا معرّف.
                        if (name in KEYED_TABLES) {
                            val rowId = row.optString("id", "")
                            if (rowId.isEmpty()) {
                                idlessRows[name] = (idlessRows[name] ?: 0) + 1
                            } else if (!seenIds.getOrPut(name) { HashSet() }.add(rowId)) {
                                dupIds[name] = (dupIds[name] ?: 0) + 1
                            }
                        }
                        inChunk++
                        storeRow(name, row)
                        seq++
                        rows++
                        // **تقدّم كل ٥٠٠ سطر**: الشاشة بتتحرك بدل ما تقف على «بيستورد…» دقايق.
                        if (rows % 500 == 0) {
                            if (shouldCancel()) throw ImportCancelled()
                            onProgress(ImportProgress(name, seq, invoices, items, 0, "$name: $seq"))
                        }
                        when (name) {
                            "invoices" -> invoices++
                            "invoice_items" -> items++
                            "payments" -> payments++
                        }
                        if (buf.length >= (1 shl 20)) flushChunk()
                    }
                    flushChunk()
                    j.endArray()
                    onProgress(ImportProgress(name, seq, invoices, items, 0, "$name: $seq"))
                }
                j.endObject()
            }
            putMeta("table_order", JSONArray(order).toString())
            if (dupIds.isNotEmpty() || idlessRows.isNotEmpty()) {
                val o = org.json.JSONObject()
                for ((t, n) in dupIds) {
                    o.put(t, org.json.JSONObject().put("dup", n).put("idless", idlessRows[t] ?: 0))
                }
                for ((t, n) in idlessRows) {
                    if (!o.has(t)) o.put(t, org.json.JSONObject().put("dup", 0).put("idless", n))
                }
                putMeta("import_dups", o.toString())
            } else {
                putMeta("import_dups", "")
            }
            restoreSettings()
            derivedSafe()
            // الأطراف اتغيّرت كلها: الفهرس يتبني من جديد (بيتبني أول بحث).
            putMeta("party_index", "")
            // **فهرس الأصناف كمان** (عيب ٥٣، ١ يناير ٢٠٢٧): `ensureItemIndex` بتتنادى على قاعدة
            // فاضية وقت إنشاء الشكل، فبتختم `item_index=1` والفهرس فاضي — وبعد الاستيراد
            // `itemWhere` كانت تبحث في فهرس فاضي وترجع صفر لكل بحث صنف (ومعاها قيمة المخزون).
            putMeta("item_index", "")
            // إحصائيات جديدة بعد استيراد كبير — الفلترة والترتيب بيعتمدوا عليها.
            try { sql.exec("ANALYZE") } catch (ignored: Throwable) {}
            writeImportCheck()
            // الجداول اللي ليها شاشة بقت مقروءة: تتزامن مع الاستيراد نفسه.
            syncSideProjections()
            // **الاستيراد بيسيب القاعدة جاهزة**: من غير السطرين دول، أول فتح بعد أي استيراد كان
            // بيلاقي `schema_version` ناقصة فيعمل `migrate()` كامل (٦.٣ ثانية على ١٠ آلاف فاتورة)
            // ويعيد `ensureAdditions` كمان — وده كان تجميد مينا بعد الاستيراد.
            markSchemaReady()
            putMeta("additions_verified", ADDITIONS)
        }

        // **سطر سجل واحد لكل استيراد** (مراجعة ١ يناير): قبل كده كان سطر لكل مستند — ٤٠٠ ألف
        // صف في `activity_log` على ٣٠٠ ألف فاتورة، وده كان ٤٠٪ من حجم النسخة الاحتياطية.
        // الملخّص بيفضل مفيد (كام مستند وإمتى) من غير ما يكبّر الملف.
        try { logImportSummary(invoices, payments, started) } catch (ignored: Throwable) {}
        // **الفهرس بقى قديم** (ob-108): الاستيراد بيدخل أصناف جديدة، فالفهرس يتعلّم إنه محتاج
        // بناء — والبناء بيحصل في الخلفية بعد الاستيراد، مش عند أول بحث المستخدم بيكتبه.
        invalidateItemIndex()
        return ImportStats(tables, rows, invoices, items, payments, System.currentTimeMillis() - started)
    }

    /** المستخدم لغى الاستيراد: بنطلع بره ونرمي قاعدة المرحلة. */
    class ImportCancelled : RuntimeException("اتلغى الاستيراد")

    internal fun storeRow(table: String, row: JSONObject) {
        val id = row.optString("id", "").ifEmpty { null }
        when (table) {
            "invoices" -> projectInvoice(row, id)
            "invoice_items" -> projectItem(row, id)
            "customers" -> projectParty(row, id, "customer")
            "suppliers" -> projectParty(row, id, "supplier")
            "payments" -> projectPayment(row, id)
            "products" -> projectProduct(row, id)
            "stock_movements" -> projectMovement(row, id)
            "reps" -> projectRep(row, id)
            "expenses" -> projectExpense(row, id)
            "price_lists" -> projectPriceList(row, id)
            "price_list_prices" -> projectListPrice(row)
            "expenses" -> projectExpense(row, id)
            "companies" -> projectCompany(row)
            "roles" -> projectRole(row)
            "members" -> projectMember(row, id)
            "permissions" -> projectPermission(row)
            "scheduled_messages" -> projectScheduled(row, id)
            // **سطور «مستورد» في الملف ما بتتنقلش**: الاستيراد بيكتبها من جديد لكل مستند،
            // فلو دخلت كمان من الملف كان السجل بيتضاعف مع كل نسخة (٣٣٩٧٠ بدل ١٦٩٨٥).
            // **سطور الاستيراد ما بتتنقلش** (لا سطر المستند القديم ولا الملخّص): الاستيراد
            // بيكتبهم من جديد، فنقلهم من الملف كان بيضاعفهم مع كل نسخة.
            "activity_log" -> if (str(row, "action") != IMPORT_ACTION && str(row, "action") != IMPORT_SUMMARY_ACTION) projectLog(row, id)
            "doc_photos" -> projectPhoto(row, id)
        }
    }

    /** **شركة من ملف النسخة**: بترجع زي ما هي، وما بتغيّرش الشركة النشطة (قرار مينا ١ يناير). */
    private fun projectCompany(row: JSONObject) {
        val id = row.optString("id", "").ifEmpty { return }
        sql.exec(
            "INSERT OR REPLACE INTO companies(id, name, address, phone, created_ms) VALUES(?,?,?,?,?)",
            listOf(id, row.optString("name", ""), row.optString("address", ""), row.optString("phone", ""),
                row.optLong("created_ms", 0L)),
        )
    }

    /** صف صورة من الملف: القايمة بس — الملف نفسه على القرص. */
    private fun projectPhoto(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO doc_photos(id, doc_id, file, bytes, created_ms, created_by) VALUES(?,?,?,?,?,?)",
            listOf(
                id, str(row, "doc_id"), str(row, "file"), num(row, "bytes").toLong(),
                num(row, "created_ms").toLong(), str(row, "created_by"),
            ),
        )
    }

    private fun projectRole(row: JSONObject) {
        val key = str(row, "key") ?: ""
        if (key.isBlank()) return
        sql.exec(
            "INSERT OR REPLACE INTO roles(key, name, built_in, sort, created_ms) VALUES(?,?,?,?,?)",
            listOf(
                key, str(row, "name") ?: key,
                if (num(row, "built_in") != 0.0) 1 else 0,
                num(row, "sort").toInt(), num(row, "created_ms").toLong(),
            ),
        )
    }

    /** عضو من الملف: الكود بالهاش بس — الملف نفسه ما بيشيلش نص صريح. */
    private fun projectMember(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO members(id, name, phone, role, locked, created_ms, code_hash, code_created_ms, expires_ms, code_salt) VALUES(?,?,?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "name"), str(row, "phone"), str(row, "role"),
                (if (num(row, "locked") != 0.0) 1 else 0), num(row, "created_ms").toLong(),
                (str(row, "code_hash") ?: "").ifBlank { null },
                if (row.has("code_created_ms") && !row.isNull("code_created_ms")) num(row, "code_created_ms").toLong() else null,
                if (row.has("expires_ms") && !row.isNull("expires_ms")) num(row, "expires_ms").toLong() else null,
                (str(row, "code_salt") ?: "").ifBlank { null },
            ),
        )
    }

    private fun projectPermission(row: JSONObject) {
        val scope = str(row, "scope") ?: ""
        val ref = str(row, "ref") ?: ""
        val key = str(row, "key") ?: ""
        if (scope.isBlank() || ref.isBlank() || key.isBlank()) return
        sql.exec(
            "INSERT OR REPLACE INTO permissions(scope, ref, key, allowed, updated_ms) VALUES(?,?,?,?,?)",
            // **`allowed` في الملف رقم (١/٠) مش بوليان**: `optBoolean` بترجّع false لأي رقم،
            // فكانت كل الصلاحيات بترجع مقفولة بعد أي نسخة.
            listOf(scope, ref, key, if (num(row, "allowed") != 0.0) 1 else 0, num(row, "updated_ms").toLong()),
        )
    }

    private fun projectScheduled(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO scheduled_messages(id, party_id, party_name, phone, body, due_ms, due_iso, status, created_ms, sent_ms) VALUES(?,?,?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "party_id"), str(row, "party_name"), str(row, "phone"), str(row, "body"),
                num(row, "due_ms").toLong(), str(row, "due_iso"), str(row, "status"),
                num(row, "created_ms").toLong(), num(row, "sent_ms").toLong(),
            ),
        )
    }

    private fun projectLog(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO activity_log(id, doc_id, doc_type, action, field, old_value, new_value, at_iso, at_ms, who) VALUES(?,?,?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "doc_id"), str(row, "doc_type"), str(row, "action"), str(row, "field"),
                str(row, "old_value"), str(row, "new_value"), str(row, "at_iso"),
                num(row, "at_ms").toLong(), str(row, "who"),
            ),
        )
    }

    /**
     * **مصروف من ملف النسخة**: البند والمبلغ والملاحظة. تاريخه بيتحوّل ليوم القاهرة زي كل
     * المستندات، عشان تقرير الفترة يقراه بنفس القاعدة.
     */
    /** الرصيد الافتتاحي على صف الطرف في `chunks` — نفس اللي جدول العرض بياخده. */
    private fun writePartyOpeningToFile(partyId: String, opening: Double) {
        val kind = sql.query("SELECT COALESCE(kind,'customer') FROM parties WHERE id = ? LIMIT 1", listOf(partyId))
            .firstOrNull()?.get(0) as? String ?: return
        val table = partyTable(kind)
        val seq = chunkOf(table, partyId) ?: return
        val row = readRow(table, partyId) ?: return
        row.put("opening_balance", Money.round2(opening))
        rewriteRows(table, { it.optString("id") == partyId }, listOf(row), setOf(seq))
    }

    private fun projectExpense(row: JSONObject, id: String?) {
        if (id == null) return
        val at = str(row, "created_at")
        sql.exec(
            "INSERT OR REPLACE INTO expenses(id, description, category, amount, created_at, cairo_day, created_ms, company_id) VALUES(?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "description"), str(row, "category"), num(row, "amount"),
                at, cairoDay(at), epochMs(at),
                // **ختم الشركة على المصروف** — من غيره كان بيروح لـ`main` ويختفي من شركته.
                str(row, "company_id") ?: companyId(),
            ),
        )
    }

    private fun projectInvoice(row: JSONObject, id: String?) {
        if (id == null) return
        val createdAt = str(row, "created_at")
        val day = cairoDay(createdAt)
        sql.exec(
            "INSERT OR REPLACE INTO invoices(id, number, number_tail, type, party_id, party_name, total, paid, created_at, cairo_day, cairo_month, subtotal, discount, extra_charges, notes, payment_recorded, refund_cash, stock_applied, updated_at, created_ms, balance_block, ref_invoice_id, paid_parts, extra_charges_raw, tax_rate, tax_amount, rep_id, rep_name, commission_rate, commission_fixed, commission_amount, footer_note, created_by, company_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "number"), numberTail(str(row, "number")), str(row, "invoice_type"),
                str(row, "party_id"), str(row, "party_name"), num(row, "total"), num(row, "paid_amount"),
                createdAt, day, day.take(7),
                num(row, "subtotal"), num(row, "discount"),
                // **الإضافات في `extra_total`** (زي الويب): `extra_charges` مصفوفة تفاصيل، مش رقم.
                (if (row.has("extra_total") && !row.isNull("extra_total")) num(row, "extra_total") else num(row, "extra_charges")),
                str(row, "notes"),
                if (row.has("payment_recorded") && !row.isNull("payment_recorded")) (if (row.optBoolean("payment_recorded")) 1 else 0) else null,
                num(row, "refund_cash"),
                if (row.has("stock_applied") && !row.isNull("stock_applied")) (if (row.optBoolean("stock_applied")) 1 else 0) else 0,
                str(row, "updated_at"),
                epochMs(createdAt),
                row.optJSONObject("balance_block")?.toString(),
                str(row, "ref_invoice_id"),
                row.optJSONArray("paid_parts")?.toString(),
                row.optJSONArray("extra_charges")?.toString(),
                // **الضريبة بتقرا من المستند نفسه**: المستند القديم اللي مالوش عمود = صفر.
                num(row, "tax_rate"),
                num(row, "tax_amount"),
                // **عمولة المندوب متجمّدة على الصف**: النسبة والمبلغ الثابت والعمولة المحسوبة.
                str(row, "rep_id"), str(row, "rep_name"),
                num(row, "commission_rate"), num(row, "commission_fixed"), num(row, "commission_amount"),
                str(row, "footer_note"),
                str(row, "created_by"),
                // **الشركة على المستند**: صف الملف بيقول شركته، والقديم بياخد المزروعة.
                str(row, "company_id") ?: DEFAULT_COMPANY_ID,
            ),
        )
        // **نوع الطرف منسوخ على المستند** وقت الكتابة (حفظ أو استيراد). في الاستيراد الأطراف
        // ممكن تتكتب بعد الفواتير، فالتعبئة العامة بتحصل كمان في `ensureAdditions`.
        try {
            sql.exec(
                "UPDATE invoices SET party_kind = (SELECT kind FROM parties p WHERE p.id = invoices.party_id) WHERE id = ?",
                listOf(id),
            )
            // طريقة الدفع الأولى على المستند (نفس اللي في `paid_parts`).
            val parts = row.optJSONArray("paid_parts")
            val method = parts?.optJSONObject(0)?.optString("method")?.takeIf { it.isNotBlank() }
            if (method != null) {
                sql.exec("UPDATE invoices SET pay_method = ? WHERE id = ?", listOf(method, id))
            }
        } catch (ignored: Throwable) {
        }
    }

    private fun projectItem(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO invoice_items(id, invoice_id, product_id, product_name, unit, qty, price, total, unit_cost, unit_factor, expiry_date, discount_kind, discount_value, discount_amount, promo_name, promo_saved) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "invoice_id"), str(row, "product_id"), str(row, "product_name"),
                str(row, "unit"), num(row, "qty"), num(row, "price"), num(row, "total"), num(row, "unit_cost"),
                if (row.has("unit_factor") && !row.isNull("unit_factor")) num(row, "unit_factor") else 1.0,
                str(row, "expiry_date"),
                str(row, "discount_kind"), num(row, "discount_value"), num(row, "discount_amount"),
                str(row, "promo_name"), num(row, "promo_saved"),
            ),
        )
    }

    private fun projectParty(row: JSONObject, id: String?, kind: String) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO parties(id, kind, name, phone, opening_balance, price_list_id, credit_limit, created_ms, lat, lon, company_id, updated_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
            listOf(
                id, kind, str(row, "name"), str(row, "phone"), num(row, "opening_balance"),
                (str(row, "price_list_id") ?: "").ifBlank { null },
                // **حد الائتمان**: صفر/فاضي = مفيش حد (مش «حد صفر»).
                if (row.has("credit_limit") && !row.isNull("credit_limit")) num(row, "credit_limit") else null,
                num(row, "created_ms").toLong(),
                // **مكان الطرف**: فاضي في الملفات القديمة = مفيش مكان (مش صفر).
                if (row.has("lat") && !row.isNull("lat")) num(row, "lat") else null,
                if (row.has("lon") && !row.isNull("lon")) num(row, "lon") else null,
                str(row, "company_id") ?: DEFAULT_COMPANY_ID,
                // **ختم التعديل**: صف قديم بلا ختم = صفر (أقدم من أي حاجة جديدة).
                num(row, "updated_ms").toLong(),
            ),
        )
    }

    private fun projectPriceList(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO price_lists(id, name, is_default, created_ms, company_id) VALUES(?,?,?,?,?)",
            listOf(
                id, str(row, "name"), if (row.optBoolean("is_default", false)) 1 else 0,
                num(row, "created_ms").toLong(),
                str(row, "company_id") ?: companyId(),
            ),
        )
    }

    private fun projectListPrice(row: JSONObject) {
        val listId = (str(row, "price_list_id") ?: "").ifBlank { str(row, "list_id") ?: "" }
        val productId = str(row, "product_id") ?: ""
        if (listId.isBlank() || productId.isBlank()) return
        sql.exec(
            "INSERT OR REPLACE INTO price_list_prices(list_id, product_id, price) VALUES(?,?,?)",
            listOf(listId, productId, num(row, "price")),
        )
    }

    private fun projectPayment(row: JSONObject, id: String?) {
        if (id == null) return
        val at = str(row, "created_at")
        sql.exec(
            "INSERT OR REPLACE INTO payments(id, party_type, party_id, amount, method, created_at, invoice_id, cairo_day, direction, number, created_ms, created_by, company_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "party_type"), str(row, "party_id"), num(row, "amount"),
                str(row, "method"), at, str(row, "invoice_id"), cairoDay(at), str(row, "direction"),
                str(row, "number"),
                epochMs(at),
                str(row, "created_by"),
                // **ختم الشركة على السند** — من غيره كان بيروح لـ`main`.
                str(row, "company_id") ?: companyId(),
            ),
        )
    }

    private fun projectProduct(row: JSONObject, id: String?) {
        if (id == null) return
        projectTiers(row, id)
        projectOffers(row, id)
        sql.exec(
            "INSERT OR REPLACE INTO products(id, name, code, barcode, alt_code, qty, sale_price, cost_price, unit, min_qty, unit2_name, unit2_factor, unit2_price, " +
                "unit3_name, unit3_factor, unit3_price, unit4_name, unit4_factor, unit4_price, created_ms, stopped_at, company_id, updated_ms) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            listOf(
                id, str(row, "name"), str(row, "code"), str(row, "barcode"), str(row, "alt_code"), num(row, "qty"), num(row, "sale_price"),
                // **التكلفة المجهولة بتفضل NULL مش صفر**: الاستيراد بيكتب `null` للصنف اللي تكلفته
                // مش معروفة، وكارت الصنف كان بيعرض ٠ (و٠ معناها «التكلفة صفر» مش «مش معروفة»).
                if (row.has("cost_price") && !row.isNull("cost_price")) num(row, "cost_price") else null,
                str(row, "unit"), num(row, "min_qty"),
                str(row, "unit2_name"), num(row, "unit2_factor"), num(row, "unit2_price"),
                str(row, "unit3_name"), num(row, "unit3_factor"), num(row, "unit3_price"),
                str(row, "unit4_name"), num(row, "unit4_factor"), num(row, "unit4_price"),
                num(row, "created_ms").toLong(),
                str(row, "stopped_at"),
                str(row, "company_id") ?: DEFAULT_COMPANY_ID,
                // **ختم التعديل**: صف قديم بلا ختم = صفر (أقدم من أي حاجة جديدة).
                num(row, "updated_ms").toLong(),
            ),
        )
    }

    /**
     * **شرائح الكمية من صف الصنف**: الصف هو الأصل، والجدول ده نسخة مقروءة بسرعة.
     * صف مفيهوش `qty_tiers` يبقى الصنف بلا شرائح، وسعره العادي زي ما هو بالحرف.
     */
    private fun projectTiers(row: JSONObject, id: String) {
        sql.exec("DELETE FROM product_qty_tiers WHERE product_id = ?", listOf(id))
        val arr = row.optJSONArray("qty_tiers") ?: return
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val min = Money.round2(o.optDouble("min_qty", 0.0))
            if (min <= 0.0) continue
            sql.exec(
                "INSERT OR REPLACE INTO product_qty_tiers(product_id, min_qty, price) VALUES(?,?,?)",
                listOf(id, min, Money.round2(o.optDouble("price", 0.0))),
            )
        }
    }

    /** **عروض الكميات من صف الصنف** — صف مفيهوش `qty_offers` يبقى الصنف بلا عروض. */
    private fun projectOffers(row: JSONObject, id: String) {
        sql.exec("DELETE FROM product_qty_offers WHERE product_id = ?", listOf(id))
        val arr = row.optJSONArray("qty_offers") ?: return
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val min = Money.round2(o.optDouble("min_qty", 0.0))
            val kind = o.optString("kind", "")
            if (min <= 0.0) continue
            if (kind != "percent" && kind != "amount" && kind != "bonus") continue
            sql.exec(
                "INSERT OR REPLACE INTO product_qty_offers(product_id, min_qty, kind, value) VALUES(?,?,?,?)",
                listOf(id, min, kind, Money.round2(o.optDouble("value", 0.0))),
            )
        }
    }

    /**
     * يكتب ملف `.json.gz` بنفس صيغة البرنامج: نفس الجداول ونفس الصفوف بالحرف (مخزّنة من الاستيراد)،
     * ونفس `_meta` و`_pending`. الملف يطلع ويدخل بين النسختين من غير فقد.
     */
    fun exportBackup(out: OutputStream): Long {
        syncSettingsBackupRows()
        syncTeamBackupRows()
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
                // **_meta بيتكتب من جديد**: عدد الصفوف لكل جدول من الملف اللي بيطلع فعلًا، مش من
                // الملف اللي دخل — وإلا أي مستند جديد يطلع «استيراد ناقص» وهو سليم.
                w.write(if (k == "_meta") refreshedMeta(v) else v)
            }
            w.write("}")
        }
        return System.currentTimeMillis() - started
    }

    /**
     * **جداول الفريق والرسائل والسجل والصلاحيات في النسخة** (١ يناير ٢٠٢٧): بتتكتب في `chunks`
     * قبل التصدير زي الإعدادات بالحرف — `table_order` لوحده بيطلّع جدول فاضي.
     *
     * وبتتحسب في `_meta` تلقائيًا (من `chunks`) وفي `writeImportCheck` (شوف القايمة هناك)،
     * فلو رجعت ناقصة الشاشة بتقول «استيراد ناقص» بدل «✓ مطابق».
     */
    private fun syncTeamBackupRows() {
        // **قايمة الصور في النسخة، والحمولة لأ** (مراجعة ١ يناير): الصور كـbase64 ضاعفت حجم
        // الملف ٢.٤ مرة وضاعفت الوقت ٦ مرات، لكن شيل الجدول كله بيخلي جهاز تاني ما يعرفش
        // إيه الصور الناقصة. فبينزل **الوصف بس** (المعرّف · المستند · المسار · الحجم · التاريخ).
        ensureTablesInExportOrder("companies", "roles", "members", "permissions", "scheduled_messages", "activity_log", "doc_photos")
        val tables = mapOf(
            "companies" to (
                "SELECT id, COALESCE(name,'') AS name, COALESCE(address,'') AS address," +
                    " COALESCE(phone,'') AS phone, created_ms FROM companies ORDER BY created_ms, id"
                ),
            "roles" to (
                "SELECT key, name, COALESCE(built_in,0) AS built_in, COALESCE(sort,0) AS sort, created_ms" +
                    " FROM roles ORDER BY sort, key"
                ),
            "members" to (
                "SELECT id, name, phone, role, COALESCE(locked,0) AS locked, created_ms," +
                    " code_hash, code_created_ms, expires_ms, COALESCE(code_salt,'') AS code_salt FROM members ORDER BY id"
                ),
            "permissions" to (
                "SELECT scope, ref, key, allowed, updated_ms FROM permissions ORDER BY scope, ref, key"
                ),
            "scheduled_messages" to (
                "SELECT id, party_id, party_name, phone, body, due_ms, due_iso, status, created_ms, sent_ms" +
                    " FROM scheduled_messages ORDER BY id"
                ),
            "activity_log" to (
                "SELECT id, doc_id, doc_type, action, field, old_value, new_value, at_iso, at_ms, who" +
                    " FROM activity_log ORDER BY id"
                ),
            // **قايمة الصور** في الملف (مش الصور نفسها): الاستعادة تعرف إيه الناقص وتقوله.
            // **الحمولة مش بتتصدّر**: `file` لو مسار قصير بيتصدّر زي ما هو، ولو نص طويل
            // (صورة base64) بيتصدّر فاضي — والحجم والتاريخ بيفضلوا، فالقايمة ترجع والملف ما يتضخمش.
            "doc_photos" to (
                "SELECT id, doc_id, CASE WHEN LENGTH(COALESCE(file,'')) <= 300 THEN file ELSE '' END AS file," +
                    " COALESCE(bytes,0) AS bytes, created_ms, created_by" +
                    " FROM doc_photos ORDER BY doc_id, created_ms, id"
                ),
        )
        val cols = mapOf(
            "companies" to listOf("id", "name", "address", "phone", "created_ms"),
            "roles" to listOf("key", "name", "built_in", "sort", "created_ms"),
            "members" to listOf("id", "name", "phone", "role", "locked", "created_ms", "code_hash", "code_created_ms", "expires_ms", "code_salt"),
            "permissions" to listOf("scope", "ref", "key", "allowed", "updated_ms"),
            "scheduled_messages" to listOf("id", "party_id", "party_name", "phone", "body", "due_ms", "due_iso", "status", "created_ms", "sent_ms"),
            "activity_log" to listOf("id", "doc_id", "doc_type", "action", "field", "old_value", "new_value", "at_iso", "at_ms", "who"),
            "doc_photos" to listOf("id", "doc_id", "file", "bytes", "created_ms", "created_by"),
        )
        sql.transaction {
            for ((table, query) in tables) {
                val names = cols.getValue(table)
                val rows = try { sql.query(query) } catch (e: Throwable) { continue }
                sql.exec("DELETE FROM chunks WHERE tbl = ?", listOf(table))
                val body = rows.joinToString(",") { r ->
                    val o = JSONObject()
                    for ((i, name) in names.withIndex()) {
                        val v = r.getOrNull(i)
                        if (v == null) o.put(name, JSONObject.NULL) else o.put(name, v)
                    }
                    o.toString()
                }
                val bytes = body.toByteArray(Charsets.UTF_8)
                val compressed = java.io.ByteArrayOutputStream(bytes.size / 4 + 64)
                GZIPOutputStream(compressed, 1 shl 15).use { it.write(bytes) }
                sql.exec(
                    "INSERT INTO chunks(tbl, seq, rows, data) VALUES(?,0,?,?)",
                    listOf(table, rows.size, compressed.toByteArray()),
                )
            }
        }
    }

    /** مزامنة كل مفاتيح الإعدادات الحالية مع صفوف ملف النسخة قبل التصدير. */
    private fun syncSettingsBackupRows() {
        ensureTablesInExportOrder("settings")
        val rows = sql.query("SELECT key, value FROM settings ORDER BY key", emptyList())
        sql.transaction {
            sql.exec("DELETE FROM chunks WHERE tbl = 'settings'")
            val body = rows.joinToString(",") { row ->
                val value = row.getOrNull(1)?.toString() ?: JSONObject.NULL
                JSONObject().put("key", row.getOrNull(0)?.toString().orEmpty()).put("value", value).toString()
            }
            val bytes = body.toByteArray(Charsets.UTF_8)
            val compressed = java.io.ByteArrayOutputStream(bytes.size / 4 + 64)
            GZIPOutputStream(compressed, 1 shl 15).use { it.write(bytes) }
            // حتى جدول فاضي ياخد chunk فارغ، عشان استعادة نسخة جديدة تقدر تميّزه عن ملف قديم.
            sql.exec(
                "INSERT INTO chunks(tbl, seq, rows, data) VALUES('settings',0,?,?)",
                listOf(rows.size, compressed.toByteArray()),
            )
        }
    }

    /** `_meta` جديدة: نفس بيانات الملف، بعدد الصفوف الحقيقي ووقت تصدير حالي. */
    private fun refreshedMeta(raw: String): String {
        val m = try { JSONObject(raw) } catch (e: Exception) { return raw }
        val per = JSONObject()
        for (t in tableOrder()) {
            val n = (sql.query("SELECT COALESCE(SUM(rows),0) FROM chunks WHERE tbl = ?", listOf(t))
                .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
            if (n > 0) per.put(t, n)
        }
        m.put("rows_per_table", per)
        m.put("exported_at", nowIso())
        // **إعدادات الشركة بتروح مع الملف** (نسبة الضريبة النهاردة، مش المحفوظة على مستند).
        val s = try { m.optJSONObject("settings") ?: JSONObject() } catch (e: Exception) { JSONObject() }
        s.put("tax_rate", taxRate())
        m.put("settings", s)
        return m.toString()
    }

    private fun projectMovement(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO stock_movements(id, product_id, warehouse_id, qty, kind, created_at, created_ms, company_id) VALUES(?,?,?,?,?,?,?,?)",
            // **الملفات القديمة بتسمّي الحقلين `delta` و`type`** (شوف تعليق `BackupNumbers`):
            // من غير الاحتياطي ده كانت الحركة بتدخل بكمية صفر ونوع فاضي.
            listOf(
                id, str(row, "product_id"), str(row, "warehouse_id"),
                if (row.has("qty") && !row.isNull("qty")) num(row, "qty") else num(row, "delta"),
                str(row, "kind") ?: str(row, "type") ?: "",
                str(row, "created_at"), epochMs(str(row, "created_at")),
                // **ختم الشركة على الحركة** — المخزن والشركة نفس الحكاية.
                str(row, "company_id") ?: companyId(),
            ),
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
            if (per == null) {
                // **مفيش بيان = مفيش تحقق** (ob-111h): قبل كده الحلقة كلها كانت بتتخطى والختم
                // بيطلع «✓ مطابق للملف» — وهو ما قارنش حاجة. الملف اللي مش من المندوب أو اللي
                // اتولّد من غير بيان بيتقال عليه الحقيقة.
                putMeta("import_check", "⚠ الملف مفيهوش بيان أرقام — الاستيراد مش متحقق")
                return
            }
            if (per != null) {
                for (t in listOf(
                    "invoices", "invoice_items", "payments", "products", "customers", "suppliers",
                    // **الفريق والرسائل والسجل والصلاحيات** — كانوا بره التحقق، فنسخة ناقصة كانت
                    // بتعدّي «✓ مطابق». أي جدول جديد في التصدير يتكتب هنا في نفس الكوميت.
                    "roles", "members", "permissions", "scheduled_messages", "activity_log",
                )) {
                    if (!per.has(t)) continue
                    val expected = per.optInt(t, -1)
                    val actual = (sql.query("SELECT COUNT(*) FROM chunks WHERE tbl = ?", listOf(t))
                        .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
                    val got = countRows(t)
                    if (got != expected) {
                        mismatch = true
                        parts.add("$t: الملف $expected · القاعدة $got" + whyMissing(t, expected - got))
                    }
                }
            }
            // **مجموع الفلوس برضه** (ob-111h): العدّاد لوحده مش كفاية — ملف فيه نفس عدد الصفوف
            // بأرقام مختلفة كان بيعدّي «مطابق». الفرق المسموح قرش واحد للتقرير.
            val sums = m.optJSONObject("sums")
            if (sums != null && sums.has("invoices_total")) {
                val expectedTotal = sums.optDouble("invoices_total", 0.0)
                val expectedPaid = sums.optDouble("invoices_paid", 0.0)
                val gotTotal = (sql.query("SELECT COALESCE(SUM(total),0) FROM invoices").firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0
                val gotPaid = (sql.query("SELECT COALESCE(SUM(paid),0) FROM invoices").firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0
                if (Math.abs(gotTotal - expectedTotal) > 0.01) {
                    mismatch = true
                    parts.add("إجمالي الفواتير: الملف " + Money.round2(expectedTotal) + " · القاعدة " + Money.round2(gotTotal))
                }
                if (Math.abs(gotPaid - expectedPaid) > 0.01) {
                    mismatch = true
                    parts.add("المدفوع: الملف " + Money.round2(expectedPaid) + " · القاعدة " + Money.round2(gotPaid))
                }
            }
            val exportedAt = m.optString("exported_at", "")
            val stamp = if (mismatch) "⚠ استيراد ناقص — " + parts.joinToString(" · ")
            else "✓ مطابق للملف" + (if (exportedAt.isNotEmpty()) " (ملف بتاريخ ${readableDate(exportedAt)})" else "")
            putMeta("import_check", stamp)
        } catch (e: Exception) {
            putMeta("import_check", "تعذر فحص الاستيراد: ${e.message}")
        }
    }

    /**
     * **الباقي على الفاتورة** (نفس `invoiceBalance` + `paid-allocation.ts`):
     *   الباقي = (الإجمالي - المدفوع) - (السندات المربوطة بيها + نصيبها من السندات غير المربوطة FIFO)
     * والمربوط بيتخصم بإشارة الاتجاه (العميل بسند داخل، المورد بسند خارج)، والمرتجع باقيه صفر.
     */
    private fun computeInvoiceRemaining(partyKey: String? = null, invoiceId: String? = null) {
        data class Inv(
            val id: String, val party: String?, val type: String, val total: Double,
            val paid: Double, val recorded: Boolean?, val createdMs: Long, val created: String,
        )

        val invWhere = ArrayList<String>(2)
        val invArgs = ArrayList<Any?>(2)
        // **نسخة واحدة من كل مستند**: النسخة المكررة (`kept = 0`) ما بتاكلش من حوض السندات
        // وتقلّل «باقي» الأصلية.
        invWhere.add("COALESCE(kept,1) = 1")
        if (partyKey != null) { invWhere.add("party_key = ?"); invArgs.add(partyKey) }
        if (invoiceId != null) { invWhere.add("id = ?"); invArgs.add(invoiceId) }
        val invoices = sql.query(
            "SELECT id, party_key, type, COALESCE(total,0), COALESCE(paid,0), payment_recorded, COALESCE(created_ms,0), COALESCE(created_at,'') FROM invoices" +
                (if (invWhere.isEmpty()) "" else " WHERE " + invWhere.joinToString(" AND ")),
            invArgs,
        ).map {
            Inv(
                id = it[0] as String,
                party = it[1] as? String,
                type = it[2] as? String ?: "",
                total = (it[3] as? Number)?.toDouble() ?: 0.0,
                paid = (it[4] as? Number)?.toDouble() ?: 0.0,
                recorded = (it[5] as? Number)?.toInt()?.let { v -> v != 0 },
                createdMs = (it[6] as? Number)?.toLong() ?: 0L,
                created = it[7] as? String ?: "",
            )
        }

        data class Pay(val party: String?, val invoiceId: String?, val amount: Double, val direction: String?, val partyType: String?)
        // **سندات ردّ الكاش مستثناة**: المرتجع بيحمل الكاش في `refund_cash`، والسند ده للعرض بس.
        // ومستند من غير طرف مالوش حوض سندات، فبنجيب سنداته المربوطة بيه هو بس.
        val payWhere: String
        val payArgs: List<Any?>
        when {
            partyKey != null -> { payWhere = "id NOT LIKE 'refund-%' AND party_key = ?"; payArgs = listOf(partyKey) }
            invoiceId != null -> { payWhere = "id NOT LIKE 'refund-%' AND invoice_id = ?"; payArgs = listOf(invoiceId) }
            else -> { payWhere = "id NOT LIKE 'refund-%'"; payArgs = emptyList() }
        }
        val payments = sql.query(
            "SELECT party_key, invoice_id, COALESCE(amount,0), direction, party_type FROM payments WHERE $payWhere",
            payArgs,
        ).map {
            Pay(
                party = it[0] as? String,
                invoiceId = (it[1] as? String)?.ifEmpty { null },
                amount = (it[2] as? Number)?.toDouble() ?: 0.0,
                direction = it[3] as? String,
                partyType = it[4] as? String,
            )
        }

        fun normal(pt: String?) = if (pt == "supplier") "out" else "in"

        // ١) السندات المربوطة: بتخصم من فاتورتها بإشارة الاتجاه.
        val linked = HashMap<String, Double>()
        val byId = HashMap<String, Inv>(invoices.size * 2)
        for (inv in invoices) byId[inv.id] = inv
        for (p in payments) {
            val target = p.invoiceId ?: continue
            val inv = byId[target] ?: continue
            val side = if (inv.type == "purchase" || inv.type == "purchase_return") "supplier" else "customer"
            val reduces = (p.direction ?: normal(p.partyType ?: side)) == normal(side)
            linked[target] = (linked[target] ?: 0.0) + if (reduces) p.amount else -p.amount
        }

        // ٢) الحوض: السندات اللي مش مربوطة بفاتورة، لكل طرف.
        val pool = HashMap<String, Double>()
        for (p in payments) {
            if (p.invoiceId != null) continue
            val party = p.party ?: continue
            if (p.amount == 0.0) continue
            // **الإشارة من الاتجاه**: القبض من العميل (والدفع للمورد) بيقلّل الدين، والعكس
            // (صرف لعميل أو قبض من مورد) **مش** بيقلّله. قبل كده كان بيتجمع بالموجب على طول،
            // فسند صرف ٥٠٠ على عميل عليه ١٠٠٠ كان بيخلّي «الباقي» ٥٠٠ بدل ١٠٠٠.
            val signed = -voucherEffect(p.partyType, p.direction, p.amount)
            pool[party] = Money.round2((pool[party] ?: 0.0) + signed)
        }

        // ٣) التوزيع: الأقدم أولًا على فواتير نفس الطرف اللي عليها دين.
        val fifo = HashMap<String, Double>()
        val debts = invoices
            .filter { it.party != null && (it.type == "credit_sale" || it.type == "purchase") }
            .sortedWith(compareBy({ it.created }, { it.id }))
        for (inv in debts) {
            val party = inv.party ?: continue
            val need = Money.round2(Math.max(0.0, inv.total - inv.paid))
            if (need <= 0.004) continue
            val available = pool[party] ?: 0.0
            if (available <= 0.004) continue
            val take = Math.min(available, need)
            fifo[inv.id] = Money.round2((fifo[inv.id] ?: 0.0) + take)
            pool[party] = Money.round2(available - take)
        }

        for (inv in invoices) {
            val isReturn = inv.type == "sale_return" || inv.type == "purchase_return"
            val paidNow = paidOnInvoice(inv.type, inv.total, inv.paid, inv.recorded)
            val effectAmount = invoiceEffect(inv.type, inv.total, inv.paid, inv.recorded, 0.0)?.amount ?: 0.0
            val shownPaid = if (isReturn) 0.0 else Money.round2(Math.max(inv.total - effectAmount, 0.0))
            val remaining = if (isReturn) 0.0 else Money.round2(
                Math.max(Money.round2(inv.total - paidNow) - Money.round2((linked[inv.id] ?: 0.0) + (fifo[inv.id] ?: 0.0)), 0.0)
            )
            val overpaid = if (isReturn) 0.0 else Money.round2(Math.max(paidNow - inv.total, 0.0))
            sql.exec(
                "UPDATE invoices SET remaining = ?, paid_shown = ?, overpaid = ? WHERE id = ?",
                listOf(remaining, shownPaid, overpaid, inv.id),
            )
        }
    }

    /**
     * **سلسلة الحساب** (نفس ترتيب الكشف و`isLaterThan` في balance-chain.ts):
     * كل مستندات الطرف وسنداته بالتاريخ؛ وفي نفس اللحظة المستندات الأول (بآخر رقم المستند لو
     * الاتنين ليهم رقم، وإلا بالمعرّف)، وبعدها السندات. بنمشي من الرصيد الافتتاحي ونسجّل
     * «الحساب السابق» و«الرصيد بعد المستند» لكل فاتورة — رقم واحد، ومجموع السلسلة = رصيد الطرف.
     */
    /** دفعات الفاتورة من نص JSON المخزّن — أي صف بايظ بيتشال، مش بيوقف الشاشة. */
    private fun parsePaidParts(raw: String?): List<PaidPart> {
        if (raw.isNullOrBlank()) return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).mapNotNull { i ->
                val o = arr.optJSONObject(i) ?: return@mapNotNull null
                val method = o.optString("method", "").ifEmpty { return@mapNotNull null }
                PaidPart(method, Money.round2(o.optDouble("amount", 0.0)), o.optString("reference", "").ifEmpty { null })
            }
        } catch (e: Exception) {
            emptyList()
        }
    }

    /** بلوك الحساب المحفوظ على الفاتورة (زي الويب) — لو ناقص أو بايظ بنرجع null ونحسب. */
    data class StoredBlock(
        val previous: Double,
        val current: Double,
        val paid: Double?,
        val remaining: Double?,
    )

    private fun parseBalanceBlock(raw: String?): StoredBlock? {
        if (raw.isNullOrBlank()) return null
        return try {
            val o = org.json.JSONObject(raw)
            fun v(k: String): Double? {
                if (!o.has(k) || o.isNull(k)) return null
                val d = o.optDouble(k, Double.NaN)
                return if (d.isNaN()) null else Money.round2(d)
            }
            val prev = v("previous") ?: return null
            val cur = v("current") ?: return null
            StoredBlock(prev, cur, v("paid"), v("remaining"))
        } catch (e: Exception) {
            null
        }
    }

    // ===================== الأصناف والجرد =====================

    /** صنف جديد أو معدّل: الاسم والكود والوحدات الأربعة والأسعار وحد الطلب. */
    data class ItemDraft(
        val name: String,
        val code: String? = null,
        /** **وقت الإيقاف** — فاضي معناه الصنف بيتباع. التعديل بيحافظ عليه (ما بيرجّعش صنف موقوف). */
        val stoppedAt: String? = null,
        /** **قسم الصنف** — «بقالة» · «مشروبات» · أو أي اسم يكتبه المستخدم. */
        val category: String? = null,
        /** الباركود اللي على العلبة — بيتقرا بالكاميرا، ومش هو الكود. */
        val barcode: String? = null,
        /** **رقم بديل** — البحث بيلاقي الصنف بالكود أو بالبديل. */
        val altCode: String? = null,
        val unit: String? = null,
        val unit2Name: String? = null,
        val unit2Factor: Double = 0.0,
        val unit2Price: Double = 0.0,
        /** المستوى التالت: المعامل **متراكم** — كام وحدة من المستوى التاني في المستوى ده. */
        val unit3Name: String? = null,
        val unit3Factor: Double = 0.0,
        val unit3Price: Double = 0.0,
        /** المستوى الرابع: نفس القاعدة — كام وحدة من المستوى التالت في المستوى ده. */
        val unit4Name: String? = null,
        val unit4Factor: Double = 0.0,
        val unit4Price: Double = 0.0,
        val salePrice: Double = 0.0,
        val costPrice: Double = 0.0,
        val minQty: Double = 0.0,
        /** الكمية المخزّنة وقت الإنشاء (الافتتاحي) — بتتغيّر بالجرد وبحركات المستندات. */
        val qty: Double = 0.0,
        /** **عروض الكميات**: شرائح «من كمية إلى سعر» بالوحدة الصغرى. فاضية = الصنف سعره العادي. */
        val tiers: List<QtyTier> = emptyList(),
        /** **عروض الكميات**: خصم نسبة/مبلغ أو وحدات هدية عند حد كمية. فاضية = مفيش عروض. */
        val offers: List<QtyOffer> = emptyList(),
    )

    private fun itemJson(id: String, draft: ItemDraft): JSONObject {
        val o = JSONObject()
        o.put("id", id)
        o.put("name", draft.name)
        if (!draft.stoppedAt.isNullOrBlank()) o.put("stopped_at", draft.stoppedAt)
        if (!draft.category.isNullOrBlank()) o.put("category", draft.category.trim())
        o.put("code", draft.code ?: JSONObject.NULL)
        o.put("barcode", draft.barcode ?: JSONObject.NULL)
        o.put("alt_code", draft.altCode ?: JSONObject.NULL)
        o.put("unit", draft.unit ?: JSONObject.NULL)
        o.put("unit2_name", draft.unit2Name ?: JSONObject.NULL)
        o.put("unit2_factor", if (draft.unit2Factor > 1.0) draft.unit2Factor else JSONObject.NULL)
        o.put("unit2_price", if (draft.unit2Price != 0.0) draft.unit2Price else JSONObject.NULL)
        // **المستويات ٣ و٤ بتتكتب بس لو مستخدمة**: الصنف اللي عنده مستويين صفه يفضل بنفس
        // الحقول القديمة بالحرف، وما يتضافش عليه عمود فاضي.
        putExtraUnit(o, 3, draft.unit3Name, draft.unit3Factor, draft.unit3Price)
        putExtraUnit(o, 4, draft.unit4Name, draft.unit4Factor, draft.unit4Price)
        o.put("sale_price", Money.round2(draft.salePrice))
        o.put("cost_price", Money.round2(draft.costPrice))
        o.put("min_qty", Money.round2(draft.minQty))
        o.put("qty", Money.round2(draft.qty))
        // **ختم التعديل**: بيتغيّر مع كل حفظ أو تعديل — أساس «مين الأحدث» في المزامنة.
        o.put("updated_ms", System.currentTimeMillis())
        // **عروض الكميات**: بتتكتب بس لو فيه شرائح — الصنف اللي بلا شرائح صفه يفضل بنفس
        // الحقول القديمة بالحرف، فمفيش تغيير في أي صنف موجود ولا في ملف مينا.
        val tiers = QtyTiers.normalize(draft.tiers.map { QtyTiers.Tier(it.minQty, it.price) })
        if (tiers.isNotEmpty()) {
            val arr = JSONArray()
            for (t in tiers) {
                arr.put(JSONObject().put("min_qty", Money.round2(t.minQty)).put("price", Money.round2(t.price)))
            }
            o.put("qty_tiers", arr)
        }
        // **العروض** بتتكتب بس لو فيه عروض — صنف بلا عروض صفه زي ما هو بالحرف.
        val offers = QtyOffers.normalize(draft.offers.map { QtyOffers.Offer(it.minQty, it.kind, it.value) })
        if (offers.isNotEmpty()) {
            val arr = JSONArray()
            for (o in offers) {
                arr.put(
                    JSONObject()
                        .put("min_qty", Money.round2(o.minQty))
                        .put("kind", o.kind)
                        .put("value", Money.round2(o.value)),
                )
            }
            o.put("qty_offers", arr)
        }
        o.put("source", "native")
        return o
    }

    private fun putExtraUnit(o: JSONObject, level: Int, name: String?, factor: Double, price: Double) {
        if (name.isNullOrBlank() || factor <= 1.0) return
        o.put("unit${level}_name", name)
        o.put("unit${level}_factor", factor)
        o.put("unit${level}_price", if (price != 0.0) price else JSONObject.NULL)
    }

    /** **إضافة صنف**: صف في الملف + الجداول + إعادة الحساب. */
    fun saveItem(draft: ItemDraft, id: String = java.util.UUID.randomUUID().toString()): String {
        val exists = sql.query("SELECT 1 FROM products WHERE id = ? LIMIT 1", listOf(id)).isNotEmpty()
        if (exists) return id
        sql.transaction {
            val obj = itemJson(id, draft)
            // **تاريخ الإضافة**: بيتكتب في صف الملف، و`projectProduct` بينقله للجدول في نفس اللحظة.
            obj.put("created_ms", System.currentTimeMillis())
            // **الشركة على الصف** (قرار مينا ١ يناير): الصنف بيتكتب وهو عارف شركته.
            obj.put("company_id", companyId())
            appendRow("products", obj)
            projectProduct(obj, id)
            indexItem(id)  // **الفهرس في نفس المعاملة** — البحث بيلاقيه فورًا
            recomputeStock(listOf(id))  // مخزون الصنف ده بس، مش القاعدة كلها
            logAdd(id, "item", "إنشاء", "الصنف", null, draft.name)
        }
        return id
    }

    /** **تعديل صنف**: نفس المعرّف، والصف بيتستبدل في الملف. */
    fun updateItem(id: String, draft: ItemDraft): Boolean {
        sql.query("SELECT 1 FROM products WHERE id = ? LIMIT 1", listOf(id)).firstOrNull() ?: return false
        val beforeItem = itemSnapshot(id)
        // **الرصيد ما بيتكتبش من خانة الصنف** (قرار مينا ١٧ ديسمبر): الرصيد بيتغيّر من «جرد»
        // بس ويسجّل حركة. الخانة بقت للقراءة، والقيمة المخزّنة بتفضل زي ما هي مهما وصل من الشاشة.
        val storedQty = (sql.query("SELECT COALESCE(qty,0) FROM products WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0
        val safeDraft = draft.copy(qty = storedQty)
        sql.transaction {
            val obj = itemJson(id, safeDraft)
            // **التعديل ما بيغيّرش تاريخ الإضافة** — والصنف القديم اللي ملوش تاريخ يفضل من غيره.
            val made = (sql.query("SELECT COALESCE(created_ms,0) FROM products WHERE id = ? LIMIT 1", listOf(id))
                .firstOrNull()?.get(0) as? Number)?.toLong() ?: 0L
            if (made > 0L) obj.put("created_ms", made)
            val seq = chunkOf("products", id)
            if (seq != null) rewriteRows("products", { it.optString("id") == id }, listOf(obj), setOf(seq))
            else appendRow("products", obj)
            projectProduct(obj, id)
            indexItem(id)  // الاسم/الكود اتغيّروا — الفهرس يتحدّث
            recomputeStock(listOf(id))  // مخزون الصنف ده بس، مش القاعدة كلها
            logItemChanges(id, beforeItem, itemSnapshot(id))
        }
        return true
    }

    /**
     * **إيقاف صنف أو رجوعه للبيع** (قرار مينا ٧ ديسمبر): الصنف اللي اتعملت عليه فواتير ما يتشالش —
     * بيتوقف. الموقوف بيختفي من قوايم البيع وصفحة الطلب، ويفضل في الفواتير والتقارير بنفس اسمه
     * وسعره، وبيبان «موقوف» في قايمة الأصناف، وينفع يترجع في أي وقت.
     *
     * بيكتب في **الاتنين**: صف الملف (اللي بيتصدّر في النسخة الاحتياطية) والعمود المقروء بسرعة.
     */
    fun setItemStopped(id: String, stoppedAt: String?): String? {
        val seq = chunkOf("products", id) ?: return "الصنف مش موجود"
        val data = sql.query("SELECT data FROM chunks WHERE tbl = 'products' AND seq = ? LIMIT 1", listOf(seq))
            .firstOrNull()?.get(0) as? ByteArray ?: return "الصنف مش موجود"
        val text = java.util.zip.GZIPInputStream(data.inputStream(), 1 shl 15).reader(Charsets.UTF_8).readText()
        val arr = JSONArray("[" + text + "]")
        var updated: JSONObject? = null
        for (i in 0 until arr.length()) {
            val o = arr.getJSONObject(i)
            if (o.optString("id") != id) continue
            if (stoppedAt.isNullOrBlank()) o.remove("stopped_at") else o.put("stopped_at", stoppedAt)
            updated = o
        }
        val row = updated ?: return "الصنف مش موجود"
        val name = row.optString("name")
        sql.transaction {
            rewriteRows("products", { it.optString("id") == id }, listOf(row), setOf(seq))
            sql.exec("UPDATE products SET stopped_at = ? WHERE id = ?", listOf(stoppedAt, id))
            logAdd(
                id, "item",
                if (stoppedAt.isNullOrBlank()) "تشغيل" else "إيقاف",
                "الصنف", null, name,
            )
        }
        return null
    }

    /** **حذف صنف**: بيترفض لو ليه حركة في أي مستند أو حركة مخزون — الكارت ما يختفيش وفيه تاريخ. */
    fun deleteItem(id: String): String? {
        sql.query("SELECT 1 FROM products WHERE id = ? LIMIT 1", listOf(id)).firstOrNull() ?: return "الصنف مش موجود"
        val lines = (sql.query("SELECT COUNT(*) FROM invoice_items WHERE product_id = ?", listOf(id))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        val moves = (sql.query("SELECT COUNT(*) FROM stock_movements WHERE product_id = ?", listOf(id))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        if (lines > 0 || moves > 0) {
            return "الصنف ده في $lines بند و$moves حركة مخزون — ما ينفعش يتشال عشان تاريخه ما يضيعش. " +
                "أوقفه بدل ما تشيله: هيختفي من البيع والطلب، ويفضل في الفواتير والتقارير."
        }
        sql.transaction {
            val seq = chunkOf("products", id)
            if (seq != null) rewriteRows("products", { it.optString("id") == id }, emptyList(), setOf(seq))
            val rid = (sql.query("SELECT rowid FROM products WHERE id = ? LIMIT 1", listOf(id))
                .firstOrNull()?.get(0) as? Number)?.toLong() ?: 0L
            sql.exec("DELETE FROM products WHERE id = ?", listOf(id))
            unindexItem(rid)
            recomputeStock(listOf(id))  // مخزون الصنف ده بس، مش القاعدة كلها
        }
        return null
    }

    /** سطر جرد: الصنف والكمية اللي اتعدّت. */
    data class CountLine(val productId: String, val counted: Double)

    /**
     * **اعتماد جرد**: الكمية المخزّنة بتبقى اللي اتعدّ، وكل سطر بياخد حركة `count` بتاريخ الاعتماد —
     * فالقاعدة اللي في الملف (الكمية + حركات بعد آخر جرد) تفضل ماشية زي ما هي.
     * بيرجع عدد الأصناف اللي اتغيّرت فعلًا.
     */
    fun applyCount(lines: List<CountLine>, at: String = Instant.now().toString()): Int {
        if (lines.isEmpty()) return 0
        var changed = 0
        var touched = 0
        // **حركة الجرد بتتسجّل على المخزن الأول**: الجرد بيظبط رصيد الصنف على مستوى الشركة،
        // والمخزن الأول هو اللي شايل الباقي — فالفرق بيبان كحركة تسوية في سجل المخزن.
        val home = homeWarehouseId()
        sql.transaction {
            for (l in lines) {
                // **المقارنة بالرقم اللي المستخدم شايفه** (عيب ١٩، ٢ يناير ٢٠٢٧): الشاشة بتعرض
                // `qty_on_hand` (= `qty` + حركة المستندات بعد آخر جرد)، والكود كان بيقارن بـ`qty`.
                // مثال: أساس ١٠٠، اتباع ١٠ ⇒ المعروض ٩٠. المستخدم يكتب ١٠٠ ⇒ `qty`=١٠٠=المعدود
                // ⇒ `continue` ⇒ «الكمية زي ما هي» والمعروض يفضل ٩٠ — رقم المستخدم بيضيع.
                val row = sql.query(
                    "SELECT COALESCE(qty,0), COALESCE(qty_on_hand, COALESCE(qty,0)) FROM products WHERE id = ? LIMIT 1",
                    listOf(l.productId),
                ).firstOrNull() ?: continue
                val before = (row.getOrNull(1) as? Number)?.toDouble()
                    ?: (row.getOrNull(0) as? Number)?.toDouble() ?: 0.0
                val differs = Math.abs(before - l.counted) >= 0.0001
                // **`qty` بيبقى المعدود في الحالتين**: الجرد بيفتح أساس جديد (`count_ms` = الحركة)،
                // فالمعروض = `qty` + حركات بعد الجرد = المعدود بالظبط. `changed` بيعُد اللي
                // اتغيّر فعلًا في الرقم اللي كان قدام المستخدم.
                sql.exec("UPDATE products SET qty = ? WHERE id = ?", listOf(Money.round2(l.counted), l.productId))
                val q = sql.query("SELECT COALESCE(qty,0) FROM products WHERE id = ? LIMIT 1", listOf(l.productId))
                    .firstOrNull()?.get(0) as? Number
                updateRowInChunks("products", l.productId) { it.put("qty", (q as? Number)?.toDouble() ?: l.counted) }
                val move = JSONObject()
                move.put("id", java.util.UUID.randomUUID().toString())
                move.put("product_id", l.productId)
                move.put("qty", Money.round2(l.counted))
                move.put("kind", "count")
                move.put("warehouse_id", home ?: JSONObject.NULL)
                move.put("created_at", at)
                move.put("source", "native")
                // **ختم الشركة على حركة الجرد** (P0): الصف بيتكتب في الملف وفي الجدول، ولو مالوش
                // شركة بيروح لـ`main` بالافتراضي — فجرد شركة ٢ كان بيظهر في شركة ١.
                move.put("company_id", companyId())
                appendRow("stock_movements", move)
                projectMovement(move, move.optString("id"))
                if (differs) changed++
                touched++
            }
            // **دايمًا**: حتى لو مفيش فرق، الحركة اتسجلت و`count_ms` لازم يتحدّث — الجرد أساس جديد.
            if (touched > 0) recomputeStock(null)
        }
        return changed
    }

    /**
     * **المخزن الأول** لو جدول المخازن موجود (شاشة المخازن هي اللي بتنشئه) — اللي شايل الباقي
     * من رصيد كل صنف. لو لسه مفيش مخازن، الحركة بتتسجّل من غير مخزن وبتتحسب على المخزن الأول
     * لما يتعمل (الرصيد مشتق من جديد، فالرقم ما بيضيعش).
     */
    private fun homeWarehouseId(): String? {
        val exists = sql.query(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'warehouses'",
            emptyList<String>(),
        )
        if (exists.isEmpty()) return null
        return sql.query(
            "SELECT id FROM warehouses ORDER BY COALESCE(created_ms,0), COALESCE(name,''), id LIMIT 1",
            emptyList<String>(),
        ).firstOrNull()?.get(0) as? String
    }

    // ===================== العملاء والموردين =====================

    /** طرف جديد أو معدّل: النوع والاسم والتليفون والرصيد الافتتاحي. */
    data class PartyDraft(
        val kind: String,
        val name: String,
        val phone: String? = null,
        val openingBalance: Double = 0.0,
    )

    private fun partyTable(kind: String) = if (kind == "supplier") "suppliers" else "customers"

    private fun partyJson(id: String, draft: PartyDraft): JSONObject {
        val o = JSONObject()
        o.put("id", id)
        o.put("name", draft.name)
        val normalizedPhone = PhoneNumbers.normalize(draft.phone)
        o.put("phone", if (normalizedPhone.isBlank()) JSONObject.NULL else normalizedPhone)
        o.put("opening_balance", Money.round2(draft.openingBalance))
        o.put("source", "native")
        // **ختم التعديل**: بيتغيّر مع كل حفظ أو تعديل — أساس «مين الأحدث» في المزامنة.
        o.put("updated_ms", System.currentTimeMillis())
        return o
    }

    /** **إضافة عميل أو مورد**: صف في الملف + الجداول + إعادة الحساب. */
    /** **اسم الطرف إلزامي** (ob-97): صف بلا اسم = صف أبيض في القايمة وكشف حساب بلا اسم. */
    fun partyNameRefusal(name: String): String? =
        if (name.trim().isEmpty()) "اكتب اسم الطرف" else null

    fun saveParty(draft: PartyDraft, id: String = java.util.UUID.randomUUID().toString()): String {
        // **الحماية في القاعدة مش في الشاشة بس** (ob-97): `PartyEditActivity` بتفحص، لكن أي مسار
        // تاني (استيراد · إنشاء من الفاتورة) كان بيعدّي الاسم الفاضي للقاعدة.
        partyNameRefusal(draft.name)?.let { throw IllegalArgumentException(it) }
        val exists = sql.query("SELECT 1 FROM parties WHERE id = ? LIMIT 1", listOf(id)).isNotEmpty()
        if (exists) return id
        sql.transaction {
            // **الفهرس الأول**: لو محتاج بناء، يتبني على الأطراف اللي موجودة قبل ما الطرف
            // الجديد يتكتب — فيدخل هو مرة واحدة بس من `indexParty` اللي تحت.
            ensurePartyIndex()
            val obj = partyJson(id, draft)
            // **تاريخ الإضافة**: نفس قاعدة الأصناف — صف الملف والجدول في عملية واحدة.
            obj.put("created_ms", System.currentTimeMillis())
            obj.put("company_id", companyId())
            appendRow(partyTable(draft.kind), obj)
            projectParty(obj, id, draft.kind)
            // **فهرس البحث**: الطرف الجديد يدخل الفهرس في نفس المعاملة.
            indexParty(id)
            // **رصيد الطرف الجديد بس** (الافتتاحي بيدخل سلسلته) — مش حساب القاعدة كلها.
            recomputeAffected(emptyList(), listOf(id), emptyList(), emptyList())
        }
        return id
    }

    /** **تعديل طرف**: نفس المعرّف، والصف بيتستبدل في ملفه. */
    fun updateParty(id: String, draft: PartyDraft): Boolean {
        val old = sql.query("SELECT kind FROM parties WHERE id = ? LIMIT 1", listOf(id)).firstOrNull() ?: return false
        val oldKind = old[0] as? String ?: "customer"
        sql.transaction {
            val obj = partyJson(id, draft)
            // **التعديل ما بيغيّرش تاريخ الإضافة**.
            val made = (sql.query("SELECT COALESCE(created_ms,0) FROM parties WHERE id = ? LIMIT 1", listOf(id))
                .firstOrNull()?.get(0) as? Number)?.toLong() ?: 0L
            if (made > 0L) obj.put("created_ms", made)
            val seq = chunkOf(partyTable(oldKind), id)
            if (seq != null) rewriteRows(partyTable(oldKind), { it.optString("id") == id }, listOf(obj), setOf(seq))
            else appendRow(partyTable(oldKind), obj)
            ensurePartyIndex()
            unindexParty(id)
            projectParty(obj, id, draft.kind)
            indexParty(id)
            recomputeAffected(emptyList(), listOf(id), emptyList(), emptyList())
        }
        return true
    }

    /** **حذف طرف**: بيترفض لو ليه مستندات أو سندات أو رصيد — الحساب ما يختفيش وفيه فلوس. */
    fun deleteParty(id: String): String? {
        val kind = sql.query("SELECT kind FROM parties WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? String ?: return "الطرف مش موجود"
        val docs = (sql.query("SELECT COUNT(*) FROM invoices WHERE party_id = ?", listOf(id))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        val vouchers = (sql.query("SELECT COUNT(*) FROM payments WHERE party_id = ?", listOf(id))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        if (docs > 0 || vouchers > 0) return "عليه $docs مستند و$vouchers سند — ما ينفعش يتشال"
        // **شيك مفتوح = مانع** (عيب ١٧، ٢ يناير ٢٠٢٧): الشيك بيفضل باسم الطرف، ولما يتحصّل بيكتب
        // سند على طرف مش موجود — الفلوس بتتحصّل من غير رصيد حد. بنرفض أي شيك في أي حالة.
        // **العمود `customer_id`** (مش `party_id`): جدول الشيكات في البرنامج بيسميه كده، والقيم
        // فيه هي معرّف الطرف — والفحص بيتخطى الجدول لو لسه ما اتعملش (شاشة الشيكات هي اللي بتنشئه).
        val hasChequesTable = sql.query(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cheques'",
            emptyList<String>(),
        ).isNotEmpty()
        val cheques = if (!hasChequesTable) 0 else (sql.query(
            "SELECT COUNT(*) FROM cheques WHERE customer_id = ?", listOf(id),
        ).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        if (cheques > 0) return "عليه $cheques شيك — ما ينفعش يتشال قبل ما تشيل الشيكات"
        val balance = (sql.query("SELECT COALESCE(balance,0) FROM parties WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0
        if (Math.abs(balance) > 0.004) return "رصيده ${Money.round2(balance)} — ما ينفعش يتشال"
        sql.transaction {
            ensurePartyIndex()
            unindexParty(id)
            val seq = chunkOf(partyTable(kind), id)
            if (seq != null) rewriteRows(partyTable(kind), { it.optString("id") == id }, emptyList(), setOf(seq))
            sql.exec("DELETE FROM parties WHERE id = ?", listOf(id))
        }
        return null
    }

    // ===================== السندات =====================

    /** سند قبض أو صرف: طرف ومبلغ وطريقة وتاريخ، وممكن يكون مربوط بفاتورة. */
    data class VoucherDraft(
        val partyType: String,
        val partyId: String,
        val amount: Double,
        val method: String,
        val direction: String? = null,
        val createdAt: String,
        val invoiceId: String? = null,
        val number: String? = null,
        val notes: String? = null,
    )

    private fun resolvedDirection(draft: VoucherDraft): String =
        draft.direction ?: (if (draft.partyType == "supplier") "out" else "in")

    /** بادئة رقم السند زي ملفه: RC للقبض من العميل، PV للصرف وللموردين. */
    fun voucherPrefix(draft: VoucherDraft): String =
        if (draft.partyType != "supplier" && resolvedDirection(draft) == "in") "RC" else "PV"

    /**
     * الرقم الجاي: أكبر رقم مستخدم لنفس البادئة **في الشركة النشطة** + ١ بخمس خانات.
     * الترقيم لكل شركة لوحده زي الفواتير — أول سند في شركة جديدة يبدأ `RC-00001`.
     */
    fun nextVoucherNumber(draft: VoucherDraft): String {
        val prefix = voucherPrefix(draft)
        var max = 0L
        for (r in sql.query("SELECT number FROM payments WHERE number LIKE ? AND " + companyClause(), listOf("$prefix-%"))) {
            val tail = (r[0] as? String)?.substringAfterLast('-')?.toLongOrNull() ?: continue
            if (tail > max) max = tail
        }
        return prefix + "-" + (max + 1).toString().padStart(5, '0')
    }

    /**
     * **هوية اللي كتب المستند**: معرّف العضو اللي على الجهاز. بيتحط على الفواتير والسندات وقت
     * الحفظ، وبيتفلتر بيه نطاق المندوب. الشاشة بتحطه بعد ما تعرف مين فاتح البرنامج.
     */
    var currentUserId: String? = null

    private fun voucherJson(id: String, number: String, draft: VoucherDraft): JSONObject {
        val o = JSONObject()
        o.put("id", id)
        o.put("number", number)
        o.put("party_type", draft.partyType)
        o.put("party_id", draft.partyId)
        o.put("amount", Money.round2(draft.amount))
        o.put("method", draft.method)
        o.put("direction", draft.direction ?: JSONObject.NULL)
        o.put("invoice_id", draft.invoiceId ?: JSONObject.NULL)
        o.put("created_at", draft.createdAt)
        o.put("notes", draft.notes ?: JSONObject.NULL)
        o.put("source", "native")
        o.put("created_by", currentUserId ?: JSONObject.NULL)
        return o
    }

    /** سند واحد بشاشته: الطرف والمبلغ والطريقة والتاريخ والربط. */
    data class Voucher(
        val id: String,
        val number: String,
        val partyType: String,
        val partyId: String?,
        val partyName: String,
        val amount: Double,
        val method: String?,
        val direction: String?,
        val invoiceId: String?,
        val createdAt: String,
        /** **مين كتب السند** — من `payments.created_by`، وهو اللي بيحكم هل المندوب يشوفه ويعدّله. */
        val createdBy: String? = null,
    )

    data class VoucherRow(
        val id: String,
        val number: String,
        val partyName: String,
        val amount: Double,
        val direction: String,
        val day: String,
        val method: String,
        val invoiceNumber: String?,
        /** أثر السند على رصيد الطرف: سالب = فلوس دخلت، موجب = فلوس خرجت. */
        val delta: Double,
    )

    /** **قايمة السندات**: الأحدث الأول، والبحث بالرقم أو اسم الطرف أو المبلغ. */
    /**
     * **فلتر قايمة السندات**: بحث + تاريخ + نوع الطرف + اتجاه + ترتيب.
     * الترتيب: `date_desc` (الافتراضي) · `date_asc` · `amount_desc` · `amount_asc` · `name_asc`.
     */
    data class VoucherFilter(
        val query: String? = null,
        val fromDay: String? = null,
        val toDay: String? = null,
        val partyType: String? = null,
        val direction: String? = null,
        val sort: String = "date_desc",
    )

    private fun voucherWhere(f: VoucherFilter): Pair<String, MutableList<Any?>> {
        val where = ArrayList<String>()
        val args = ArrayList<Any?>()
        where.add("1=1")
        // **السندات بتاعة الشركة النشطة بس** (١ يناير ٢٠٢٧).
        where.add(companyClause("y"))
        // **ونطاق المندوب**: المندوب بيشوف سنداته هو بس — زي الفواتير بالحرف.
        repClause("y.created_by")?.let { where.add(it) }
        f.fromDay?.takeIf { it.isNotBlank() }?.let { where.add("y.cairo_day >= ?"); args.add(it) }
        f.toDay?.takeIf { it.isNotBlank() }?.let { where.add("y.cairo_day <= ?"); args.add(it) }
        f.partyType?.takeIf { it.isNotBlank() }?.let { where.add("y.party_type = ?"); args.add(it) }
        f.direction?.takeIf { it.isNotBlank() }?.let { where.add("y.direction = ?"); args.add(it) }
        val q = f.query?.trim().orEmpty()
        if (q.isNotEmpty()) {
            where.add("(COALESCE(y.number,'') LIKE ? OR COALESCE(p.name,'') LIKE ? OR CAST(COALESCE(y.amount,0) AS TEXT) LIKE ?)")
            args.add("%$q%"); args.add("%$q%"); args.add("%$q%")
        }
        return where.joinToString(" AND ") to args
    }

    private fun voucherOrder(sort: String): String = when (sort) {
        "date_asc" -> "y.created_ms ASC, y.id ASC"
        "amount_desc" -> "COALESCE(y.amount,0) DESC, y.id DESC"
        "amount_asc" -> "COALESCE(y.amount,0) ASC, y.id DESC"
        "name_asc" -> "COALESCE(p.name,'') ASC, y.id DESC"
        // **العمود نفسه مش COALESCE**: الترتيب على تعبير بيمنع SQLite من استخدام فهرس
        // `created_ms`، وكل قايمة سندات كانت بتعمل مسح وفرز للجدول كله. والترتيب واحد:
        // الصف اللي تاريخه NULL بيتعامل كأنه صفر في الحالتين.
        else -> "y.created_ms DESC, y.id DESC"
    }

    fun countVouchersFiltered(f: VoucherFilter): Int {
        val (where, args) = voucherWhere(f)
        return (sql.query(
            "SELECT COUNT(*) FROM payments y LEFT JOIN parties p ON p.id = y.party_key WHERE $where",
            args,
        ).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }

    fun pageVouchersFiltered(offset: Int, limit: Int, f: VoucherFilter): List<VoucherRow> {
        val (where, args) = voucherWhere(f)
        args.add(limit); args.add(offset)
        return sql.query(
            """SELECT y.id, COALESCE(y.number,''), COALESCE(p.name, ''), COALESCE(y.amount,0),
                      COALESCE(y.direction,''), COALESCE(y.cairo_day,''), COALESCE(y.method,''),
                      (SELECT i.number FROM invoices i WHERE i.id = y.invoice_id LIMIT 1),
                      COALESCE(y.voucher_delta, 0)
               FROM payments y LEFT JOIN parties p ON p.id = y.party_key
               WHERE $where
               ORDER BY """ + voucherOrder(f.sort) + " LIMIT ? OFFSET ?",
            args,
        ).map {
            VoucherRow(
                id = it[0] as String,
                number = it[1] as? String ?: "",
                partyName = it[2] as? String ?: "",
                amount = (it[3] as? Number)?.toDouble() ?: 0.0,
                direction = it[4] as? String ?: "",
                day = it[5] as? String ?: "",
                method = it[6] as? String ?: "",
                invoiceNumber = (it[7] as? String)?.ifBlank { null },
                delta = (it[8] as? Number)?.toDouble() ?: 0.0,
            )
        }
    }

    fun vouchersPage(offset: Int, limit: Int, query: String? = null): List<VoucherRow> {
        val q = query?.trim().orEmpty()
        // **الشركة النشطة** قبل أي عدّ (قرار مينا ١ يناير): السندات ليها `company_id` كمان.
        val where = StringBuilder("1=1 AND " + companyClause("y"))
        // **نطاق المندوب**: السند بيتبع فاتورته؛ السند الحر (بلا فاتورة) ظاهر للكل.
        repClause()?.let {
            where.append(" AND (y.invoice_id IS NULL OR y.invoice_id = '' OR y.invoice_id IN " +
                "(SELECT i.id FROM invoices i WHERE " + it + "))")
        }
        val args = ArrayList<Any?>()
        if (q.isNotEmpty()) {
            where.append(" AND (COALESCE(y.number,'') LIKE ? OR COALESCE(p.name,'') LIKE ? OR CAST(COALESCE(y.amount,0) AS TEXT) LIKE ?)")
            val like = "%$q%"
            args.add(like); args.add(like); args.add(like)
        }
        args.add(limit); args.add(offset)
        return sql.query(
            """SELECT y.id, COALESCE(y.number,''), COALESCE(p.name, ''), COALESCE(y.amount,0),
                      COALESCE(y.direction,''), COALESCE(y.cairo_day,''), COALESCE(y.method,''),
                      (SELECT i.number FROM invoices i WHERE i.id = y.invoice_id LIMIT 1),
                      COALESCE(y.voucher_delta, 0)
               FROM payments y LEFT JOIN parties p ON p.id = y.party_key
               WHERE $where
               ORDER BY y.created_ms DESC, y.id DESC LIMIT ? OFFSET ?""",
            args,
        ).map {
            VoucherRow(
                id = it[0] as String,
                number = it[1] as? String ?: "",
                partyName = it[2] as? String ?: "",
                amount = (it[3] as? Number)?.toDouble() ?: 0.0,
                direction = it[4] as? String ?: "",
                day = it[5] as? String ?: "",
                method = it[6] as? String ?: "",
                invoiceNumber = (it[7] as? String)?.ifBlank { null },
                delta = (it[8] as? Number)?.toDouble() ?: 0.0,
            )
        }
    }

    /** **عدّاد السندات** — نفس فلتر القايمة (الشركة + نطاق المندوب)، فالعنوان والقايمة يتفقوا. */
    fun countVouchers(): Int = countVouchersFiltered(VoucherFilter())

    fun voucher(id: String): Voucher? {
        val r = sql.query(
            """SELECT p.id, COALESCE(p.number,''), COALESCE(p.party_type,'customer'), p.party_id,
                      COALESCE(pt.name, ''), COALESCE(p.amount,0), p.method, p.direction,
                      p.invoice_id, COALESCE(p.created_at,''), COALESCE(p.created_by,'')
               FROM payments p LEFT JOIN parties pt ON pt.id = p.party_id
               WHERE p.id = ? LIMIT 1""",
            listOf(id),
        ).firstOrNull() ?: return null
        return Voucher(
            id = r[0] as String,
            number = r[1] as? String ?: "",
            partyType = r[2] as? String ?: "customer",
            partyId = r[3] as? String,
            partyName = r[4] as? String ?: "",
            amount = Money.round2((r[5] as? Number)?.toDouble() ?: 0.0),
            method = r[6] as? String,
            direction = r[7] as? String,
            invoiceId = r[8] as? String,
            createdAt = r[9] as? String ?: "",
            createdBy = (r[10] as? String)?.ifBlank { null },
        )
    }

    /** **إضافة سند**: صف في الملف + الجداول + إعادة حساب الحساب كله، في معاملة واحدة. */
    fun saveVoucher(draft: VoucherDraft, id: String = java.util.UUID.randomUUID().toString()): String {
        val exists = sql.query("SELECT 1 FROM payments WHERE id = ? LIMIT 1", listOf(id)).isNotEmpty()
        if (exists) return id
        // **حماية مزدوجة** (عيب ١٧): سند على طرف مش موجود ما بيتكتبش — الفلوس تتحصّل من غير
        // رصيد حد. الشاشات بتمنع ده أصلاً، والقاعدة تمنعه كمان.
        val partyExists = sql.query("SELECT 1 FROM parties WHERE id = ? LIMIT 1", listOf(draft.partyId)).isNotEmpty()
        if (!partyExists) throw IllegalArgumentException("الطرف مش موجود — السند ما اتحفظش")
        sql.transaction {
            val number = draft.number?.takeIf { it.isNotBlank() } ?: nextVoucherNumber(draft)
            val obj = voucherJson(id, number, draft)
            appendRow("payments", obj)
            projectPayment(obj, id)
            // **الطرف صاحب السند بس** — مش حساب القاعدة كلها (كان بيموت رام عند مليون).
            recomputeAffected(emptyList(), listOf(draft.partyId), emptyList(), emptyList())
            logAdd(id, "voucher", "إنشاء", "السند", null, "رقم " + number + " · " + fmtNum(draft.amount))
        }
        return id
    }

    /** **تعديل سند**: نفس المعرّف والرقم، والصف بيتستبدل في الملف. */
    fun updateVoucher(id: String, draft: VoucherDraft): Boolean {
        val old = sql.query("SELECT number, COALESCE(party_id,'') FROM payments WHERE id = ? LIMIT 1", listOf(id)).firstOrNull() ?: return false
        val number = old[0] as? String ?: draft.number ?: ""
        val oldParty = (old[1] as? String)?.ifBlank { null }
        val beforeVoucher = voucherSnapshot(id)
        sql.transaction {
            val obj = voucherJson(id, number, draft)
            val seq = chunkOf("payments", id)
            if (seq != null) {
                rewriteRows("payments", { it.optString("id") == id }, listOf(obj), setOf(seq))
            } else {
                appendRow("payments", obj)
            }
            projectPayment(obj, id)
            // الطرف القديم والجديد — تعديل سند ممكن ينقله من طرف لطرف.
            recomputeAffected(emptyList(), listOf(oldParty, draft.partyId), emptyList(), emptyList())
            logVoucherChanges(id, beforeVoucher, voucherSnapshot(id))
        }
        return true
    }

    /** **حذف سند**: بيتشال من الملف ومن الجداول، والحساب يتعاد. */
    fun deleteVoucher(id: String): Boolean {
        val exists = sql.query("SELECT 1 FROM payments WHERE id = ? LIMIT 1", listOf(id)).isNotEmpty()
        if (!exists) return false
        val beforeVoucher = voucherSnapshot(id)
        val goneParty = (sql.query("SELECT COALESCE(party_id,'') FROM payments WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? String)?.ifBlank { null }
        sql.transaction {
            val seq = chunkOf("payments", id)
            if (seq != null) rewriteRows("payments", { it.optString("id") == id }, emptyList(), setOf(seq))
            sql.exec("DELETE FROM payments WHERE id = ?", listOf(id))
            recomputeAffected(emptyList(), listOf(goneParty), emptyList(), emptyList())
            logAdd(id, "voucher", "حذف", "السند", beforeVoucher["number"]?.let { "رقم $it" }, null)
        }
        return true
    }

    /** رقم التشنك اللي فيه الصف — لتعديل تشنك واحد بس بدل الجدول كله. */
    private fun chunkOf(tbl: String, id: String): Int? {
        if (tbl == "invoices") {
            return (sql.query("SELECT chunk FROM invoice_raw WHERE id = ? LIMIT 1", listOf(id))
                .firstOrNull()?.get(0) as? Number)?.toInt()
        }
        for (r in sql.query("SELECT seq, data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(tbl))) {
            val seq = (r[0] as? Number)?.toInt() ?: continue
            val text = java.util.zip.GZIPInputStream((r[1] as ByteArray).inputStream(), 1 shl 15)
                .reader(Charsets.UTF_8).readText()
            if (text.contains("\"id\":\"" + id + "\"")) return seq
        }
        return null
    }

    /**
     * **حذف فاتورة**: بترجيع المخزون لو كانت كميتها متسجّلة، وبنودها بتتشال من الملف، والحساب
     * بيتعاد. الفاتورة اللي ليها سندات مربوطة بتترفض — السند ما يفضلش معلّق في الهوا.
     */
    fun deleteInvoice(id: String): String? {
        val head = sql.query(
            "SELECT COALESCE(number,''), COALESCE(stock_applied,0), COALESCE(type,'') FROM invoices WHERE id = ? LIMIT 1",
            listOf(id),
        ).firstOrNull() ?: return "الفاتورة مش موجودة"
        // **سند ردّ الكاش (`refund-…`) جزء من المرتجع مش سند مربوط**: قبل كده كان بيمنع حذف
        // أي مرتجع فيه كاش — مفيش طريقة تفك الربط في البرنامج، فالمرتجع كان بيفضل للأبد.
        val linked = sql.query(
            "SELECT COUNT(*) FROM payments WHERE invoice_id = ? AND id NOT LIKE 'refund-%'",
            listOf(id),
        ).firstOrNull()?.get(0) as? Number ?: 0
        if ((linked.toInt()) > 0) return "في $linked سند مربوط بالفاتورة — اشيل الربط الأول"
        // **مرتجع مربوط بالفاتورة**: حذف الفاتورة ويسيب المرتجع بيخلّي صافي البيع سالب
        // (المستند الأصلي راح والمرتجع لسه بيتحسب). الحذف بيقف هنا.
        val returns = sql.query(
            "SELECT COUNT(*) FROM invoices WHERE ref_invoice_id = ? AND COALESCE(kept,1) = 1",
            listOf(id),
        ).firstOrNull()?.get(0) as? Number ?: 0
        if ((returns.toInt()) > 0) return "في $returns مرتجع مربوط بالفاتورة — امسح المرتجع الأول"
        val stockApplied = ((head[1] as? Number)?.toInt() ?: 0) != 0
        // **اللي هيحتاج إعادة حساب بعد الحذف** — بنقراه قبل ما الصف يختفي.
        val goneParty = sql.query("SELECT party_id FROM invoices WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? String
        val goneProducts = sql.query(
            "SELECT DISTINCT product_id FROM invoice_items WHERE invoice_id = ? AND product_id IS NOT NULL",
            listOf(id),
        ).mapNotNull { it[0] as? String }
        val goneDay = sql.query("SELECT cairo_day FROM invoices WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? String
        sql.transaction {
            if (stockApplied) {
                val lines = sql.query(
                    "SELECT product_id, product_name, unit, qty, price, COALESCE(unit_factor,1) FROM invoice_items WHERE invoice_id = ?",
                    listOf(id),
                ).map {
                    DraftLine(
                        productId = it[0] as? String,
                        productName = it[1] as? String ?: "",
                        unit = it[2] as? String,
                        qty = (it[3] as? Number)?.toDouble() ?: 0.0,
                        price = (it[4] as? Number)?.toDouble() ?: 0.0,
                        unitFactor = (it[5] as? Number)?.toDouble() ?: 1.0,
                    )
                }
                applyStock(head[2] as? String ?: "", lines, -1.0)
            }
            val itemChunks = sql.query("SELECT DISTINCT seq FROM item_chunk WHERE invoice_id = ?", listOf(id))
                .mapNotNull { (it[0] as? Number)?.toInt() }.toSet()
            if (itemChunks.isNotEmpty()) {
                rewriteRows("invoice_items", { it.optString("invoice_id") == id }, emptyList(), itemChunks)
                sql.exec("DELETE FROM item_chunk WHERE invoice_id = ?", listOf(id))
            }
            // **سند ردّ الكاش بيتشال مع المرتجع** (في الجدول وفي الملف).
            step("del.refund") {
                val refundId = "refund-$id"
                val refundSeq = chunkOf("payments", refundId)
                if (refundSeq != null) {
                    rewriteRows("payments", { it.optString("id") == refundId }, emptyList(), setOf(refundSeq))
                }
                sql.exec("DELETE FROM payments WHERE id = ?", listOf(refundId))
            }
            step("del.rows") {
                val invChunk = chunkOf("invoices", id)
                if (invChunk != null) rewriteRows("invoices", { it.optString("id") == id }, emptyList(), setOf(invChunk))
                sql.exec("DELETE FROM invoice_items WHERE invoice_id = ?", listOf(id))
                sql.exec("DELETE FROM invoices WHERE id = ?", listOf(id))
                sql.exec("DELETE FROM invoice_raw WHERE id = ?", listOf(id))
            }
            // **سعر الشراء على الكارت يرجع للي قبلها** (مراجعة ١ يناير): `cost_price` بيتكتب
            // من فاتورة الشراء، فلو آخر شراء اتمسح والكارت فضل بسعرها، الكارت بيشاور على
            // مستند مش موجود — والكارت يبقى ١٢ والفاتورة الأخيرة ١٠.
            step("del.cost") { if ((head[2] as? String) == "purchase") refreshPurchaseCost(goneProducts) }
            // **مش حساب كامل**: الطرف اللي الفاتورة كانت عليه وأصنافها بس.
            step("del.derived") {
                recomputeAffected(
                    emptyList(),
                    listOfNotNull(goneParty),
                    goneProducts,
                    listOf((head[2] as? String ?: "") to (head[0] as? String ?: "")),
                )
            }
            goneDay?.let { refreshDailyProducts(listOf(it)) }
            logAdd(id, "invoice", "حذف", "المستند", head[0] as? String ?: null, null)
        }
        // **صور المستند بتتمسح معاه** (١ يناير ٢٠٢٧): الصفوف هنا، والملفات من `Photos`
        // عن طريق الخطاف — عشان مفيش ملفات يتيمة على التليفون.
        sql.exec("DELETE FROM doc_photos WHERE doc_id = ?", listOf(id))
        try { onDocDeleted?.invoke(id) } catch (ignored: Throwable) {}
        return null
    }

    // ===================== إضافة وتعديل المستندات =====================

    /** بند في فاتورة جديدة أو معدّلة. الكمية بوحدة البند، والوحدة الكبيرة بمعاملها. */
    /** طريقة دفع واحدة في الفاتورة: نقدي · إنستاباي · محفظة · تحويل · شيك. */
    data class PaidPart(val method: String, val amount: Double, val reference: String? = null)

    data class DraftLine(
        val productId: String?,
        val productName: String,
        val unit: String?,
        val qty: Double,
        val price: Double,
        val unitFactor: Double = 1.0,
        val unitCost: Double? = null,
        /**
         * **تاريخ صلاحية البند** (اختياري، على الشراء بس). البند اللي مالوش تاريخ ما بيتخزنش
         * ليه تاريخ وما بيدخلش تقرير الصلاحيات — ما بنخترعش تاريخ.
         */
        val expiry: String? = null,
        /** **خصم السطر**: نسبة (`percent` ٠..١٠٠) أو مبلغ (`amount`). صفر = مفيش خصم. */
        val discountKind: String? = null,
        val discountValue: Double = 0.0,
        /** اسم عرض الكمية اللي اتطبق على السطر (لو جاء من عرض) — بيتحفظ مع البند. */
        val promoName: String? = null,
        /** **توفير العرض** كما اتحسب لحظة تطبيقه — مستقل عن تعديل الخصم بعد كده. */
        val promoSaved: Double = 0.0,
    ) {
        /** إجمالي السطر قبل خصمه. */
        val gross: Double get() = Money.round2(qty * price)
        /** خصم السطر بالفلوس. */
        val discountAmount: Double get() = lineDiscountAmount(gross, discountKind, discountValue)
        /** **إجمالي السطر بعد خصمه** — اللي بيتحفظ على البند واللي كل الإجماليات بتجمعه. */
        val netTotal: Double get() = Money.round2(gross - discountAmount)
    }

    /** اللي شاشة الإضافة بتجمعه. أي رقم بيتحسب هنا مرة واحدة، والشاشة مش بتحسب حاجة. */
    data class InvoiceDraft(
        val type: String,
        val partyId: String?,
        val partyName: String,
        val createdAt: String,
        val lines: List<DraftLine>,
        val discount: Double = 0.0,
        val extraCharges: Double = 0.0,
        val paid: Double = 0.0,
        val paymentRecorded: Boolean = true,
        val notes: String? = null,
        val refundCash: Double = 0.0,
        /**
         * **الإجمالي اللي بيتحفظ فعلًا.** لما المستخدم يفتح فاتورة قديمة وما يلمسش بنودها، الإجمالي
         * المخزّن هو اللي بيتحفظ زي ما هو — البنود سجل تاريخي والإجمالي هو اللي الحساب ماشي عليه.
         * أول ما يلمس بند، الإجمالي يتبع البنود (ويتقال للمستخدم قبل الحفظ).
         */
        val overrideTotal: Double? = null,
        /** الفاتورة الأصلية للمرتجع — المرتجع بيتتبع منها. */
        val refInvoiceId: String? = null,
        /** دفعات الفاتورة بطرقها؛ لو فاضية، المدفوع هو `paid` لوحده. */
        val paidParts: List<PaidPart> = emptyList(),
        /** تفاصيل الإضافات الأصلية (من الملف) — بتترجع زي ما هي عشان أسماء السطور ما تضيعش. */
        val extraChargesRaw: String? = null,
        /**
         * **نسبة ضريبة القيمة المضافة (٪) وقت الحفظ**: من إعداد الشركة لفاتورة جديدة، ومن
         * المستند الأصلي عند تعديله أو عند المرتجع — مش من النسبة الحالية للشركة.
         */
        val taxRate: Double = 0.0,
        /**
         * **ضريبة محفوظة على المستند بتفضل زي ما هي**: لما المستخدم يفتح فاتورة قديمة وما
         * يلمسش بنودها، الإجمالي المخزّن بيتحفظ — وضريبته معاه بالحرف.
         */
        val overrideTax: Double? = null,
        /** **المندوب على المستند** ونسبته ومبلغه الثابت — بيتحفظوا مع المستند فبتتجمّد العمولة. */
        val repId: String? = null,
        val repName: String? = null,
        val commissionRate: Double = 0.0,
        val commissionFixed: Double = 0.0,
        /** ملاحظة الفاتورة المثبتة وقت حفظها، مستقلة عن الإعداد الافتراضي والملاحظات الداخلية. */
        val footerNote: String? = null,
    ) {
        /** **مجموع السطور بعد خصم كل سطر** — وبعده خصم الفاتورة الكلي. */
        val subtotal: Double get() = Money.round2(lines.sumOf { it.netTotal })
        val linesTotal: Double get() = Money.round2(subtotal - discount + extraCharges)
        /**
         * **الضريبة بتتبع الإعداد** (قرار مينا ١ يناير ٢٠٢٧): النسبة من الإعدادات لما تكون مفعّلة،
         * وصفر لما تكون مطفية — فالسطر ما يظهرش خالص على مستند شركة مش بتتعامل بضريبة.
         * **المستند القديم اللي عليه ضريبة مخزّنة بيفضل بضريبته** (`overrideTax`)، والمرتجع بيفضل
         * بنصيبه من ضريبة الأصل — مش بنسبة النهاردة.
         */
        val tax: Double get() = overrideTax?.let { Money.round2(it) }
            ?: Money.round2(linesTotal * taxRate / 100.0)
        /** الإجمالي قبل أي إجمالي محفوظ: البنود + الضريبة (الضريبة فوق الإجمالي، مش جواه). */
        val computedTotal: Double get() = Money.round2(linesTotal + tax)
        /** المدفوع = مجموع الدفعات لو موجودة، وإلا الرقم المكتوب. */
        val paidTotal: Double get() = if (paidParts.isEmpty()) Money.round2(paid) else Money.round2(paidParts.sumOf { it.amount })
        val total: Double get() = overrideTotal ?: computedTotal


        /**
         * **قاعدة الضريبة (قرار مينا ١ يناير ٢٠٢٧): العمولة على إجمالي الأصناف قبل الضريبة.**
         *
         * - مستند محفوظ بإجماليه القديم (`overrideTotal`): نطلّع منه ضريبته المحفوظة.
         * - غير كده: `linesTotal` — إجمالي البنود بعد خصم الفاتورة والإضافات، **قبل** الضريبة.
         *   (الضريبة بتتحط فوق الإجمالي مش جواه — `computedTotal = linesTotal + tax`.)
         */
        /**
         * **أساس العمولة = `subtotal - discount`** (قرار مينا ١ يناير ٢٠٢٧): البنود بعد خصم
         * الفاتورة، **من غير الإضافات** (توصيل/تحميل) ومن غير ضريبة. الإضافات فلوس بتتاخد
         * على الشحن مش بضاعة بيتباع عليها عمولة.
         */
        val commissionBase: Double get() = overrideTotal?.let { Money.round2(it - tax) }
            ?: Money.round2(subtotal - discount)

        /**
         * **العمولة المحسوبة على المستند** — على الصافي بعد المرتجعات، وبالنسبة والمبلغ
         * المسجّلين على المستند نفسه (مش نسبة المندوب النهاردة)، **ومن غير الضريبة**.
         */
        val commission: Double get() = Commission.of(type, commissionBase, commissionRate, commissionFixed)
    }

    /**
     * **بادئة الرقم** لما مفيش مستند سابق يكمّل عليه (شركة جديدة فاضية).
     * **شكل واحد للنوع في البرنامج كله**: أرقام مينا الحقيقية `L-CS-16730`، فالجديد على شركة
     * فاضية يبدأ `L-CS-00001` — مش `CS-00001`. لو الشكلين اختلفوا، العميل بيشوف غلط.
     */
    fun numberPrefix(type: String): String = when (type) {
        "cash_sale" -> "L-CS"
        "credit_sale" -> "L-CR"
        "purchase" -> "L-PU"
        "sale_return" -> "L-SR"
        else -> "L-PR"
    }

    /**
     * **الرقم الجاي** = أكبر رقم مستخدم للنوع ده + ١، بخمس خانات على الأقل.
     * بيعتمد على `number_tail` لكل المستندات (حتى غير المحتفظ بيها) فمستحيل يتكرر رقم بعد حذف.
     */
    fun nextInvoiceNumber(type: String): String {
        // **رقم بس، بلا بادئة نوع** (قرار مينا ٥ ديسمبر) و**عدّاد واحد لكل الأنواع** (١ يناير):
        // عدّاد لكل نوع كان ممكن يطلّع نفس الرقم على مستندين مختلفين بعد شيل البادئة.
        // والأرقام القديمة (`L-CS-16731`) بتفضل بشكلها — الجديد بس هو اللي بيتغيّر.
        //
        // **العدّاد ما يرجعش لورا**: أعلى رقم بيتسجل في `meta` (`doc_counter`) وبيزيد بس،
        // فحذف آخر مستند ما بيرجّعش الرقم اللي بعده للي اتحذف.
        // **الترقيم لكل شركة لوحده** (قرار مينا ١ يناير): شركة ٢ بتبدأ من ١، وأرقام شركة ١
        // ما بتتحركش. العدّاد في `meta` بمفتاح فيه معرّف الشركة.
        val maxTable = (sql.query(
            "SELECT COALESCE(MAX(number_tail),0) FROM invoices WHERE COALESCE(company_id, ?) = ?",
            listOf(DEFAULT_COMPANY_ID, companyId()),
        ).firstOrNull()?.get(0) as? Number)?.toLong() ?: 0L
        val stored = (meta("doc_counter:" + companyId()) ?: "").toLongOrNull() ?: 0L
        val next = Math.max(maxTable, stored) + 1
        return next.toString().padStart(5, '0')
    }

    /**
     * **حجز الرقم وقت الحفظ** — هو ده اللي بيكتب العدّاد في `meta`، مش `nextInvoiceNumber`.
     * السبب (مراجعة ١ يناير): الشاشة بتحتاج تعرض الرقم قبل الحفظ، ولو العرض بيكتب العدّاد
     * فالرقم بيقفز لما المستخدم يفتح الشاشة ويقفلها من غير ما يحفظ. والكتابة جوه معاملة
     * الحفظ، فاللي بيتحفظ هو اللي بيحرّك العدّاد — والعدّاد ما يرجعش لورا بعد حذف.
     */
    fun reserveInvoiceNumber(type: String): String {
        val number = nextInvoiceNumber(type)
        putMeta("doc_counter:" + companyId(), number.toLong().toString())
        return number
    }

    private fun isReturnType(type: String) = type == "sale_return" || type == "purchase_return"

    /** إشارة الكمية على المخزن: المشتريات ومرتجع البيع بتزوّد، البيع ومرتجع الشراء بتنقص. */
    private fun stockSign(type: String) = if (type == "purchase" || type == "sale_return") 1.0 else -1.0

    private fun invoiceJson(
        id: String,
        number: String,
        draft: InvoiceDraft,
        stockApplied: Boolean,
        updatedAt: String,
    ): JSONObject {
        val o = JSONObject()
        o.put("id", id)
        o.put("number", number)
        o.put("invoice_type", draft.type)
        o.put("party_id", draft.partyId ?: JSONObject.NULL)
        o.put("party_name", draft.partyName)
        o.put("subtotal", draft.subtotal)
        o.put("discount", Money.round2(draft.discount))
        o.put("total", draft.total)
        o.put("paid_amount", draft.paidTotal)
        o.put("payment_recorded", draft.paymentRecorded)
        o.put("notes", draft.notes ?: JSONObject.NULL)
        o.put("refund_cash", Money.round2(draft.refundCash))
        o.put(
            "extra_charges",
            try { if (draft.extraChargesRaw.isNullOrBlank()) JSONArray() else JSONArray(draft.extraChargesRaw) } catch (e: Exception) { JSONArray() },
        )
        o.put("extra_total", Money.round2(draft.extraCharges))
        // **الضريبة محفوظة على المستند**: المبلغ والنسبة، مش محسوبين من إعداد الشركة وقت العرض.
        o.put("tax_rate", Money.round2(draft.taxRate))
        o.put("tax_amount", draft.tax)
        o.put("stock_applied", stockApplied)
        o.put("created_at", draft.createdAt)
        o.put("updated_at", updatedAt)
        o.put("ref_invoice_id", draft.refInvoiceId ?: JSONObject.NULL)
        val parts = JSONArray()
        for (part in draft.paidParts) {
            val po = JSONObject()
            po.put("method", part.method)
            po.put("amount", Money.round2(part.amount))
            po.put("reference", part.reference ?: JSONObject.NULL)
            parts.put(po)
        }
        o.put("paid_parts", parts)
        // **المندوب والعمولة**: بيتحفظوا على المستند وقت الحفظ، فالنسبة لو اتغيّرت بعد كده
        // المستند القديم ما بيتغيّرش (قاعدة التجميد).
        o.put("rep_id", draft.repId ?: JSONObject.NULL)
        o.put("rep_name", draft.repName ?: JSONObject.NULL)
        o.put("commission_rate", Money.round2(draft.commissionRate))
        o.put("commission_fixed", Money.round2(draft.commissionFixed))
        o.put("commission_amount", draft.commission)
        val footerNote = InvoiceFooterNote.normalize(draft.footerNote.orEmpty())
        o.put("footer_note", if (footerNote.isEmpty()) JSONObject.NULL else footerNote)
        o.put("created_by", currentUserId ?: JSONObject.NULL)
        o.put("source", "native")
        return o
    }

    /**
     * بند الفاتورة كما بيتحفظ. **التكلفة بتتثبت هنا** (قاعدة مينا): البند بياخد تكلفته من
     * `lineUnitCost` وقت الحفظ — فلو تكلفة الصنف اتغيّرت بعد كده، الفاتورة القديمة ما بتتغيّرش.
     */
    /**
     * @param frozenCost لما يبقى مش `null`، التكلفة بتتكتب زي ما هي بالحرف — **من غير أي رجوع
     * لتكلفة كارت الصنف النهاردة**. ده مسار تعديل فاتورة بيع قديمة: تكلفتها تاريخ، مش تكلفة النهاردة.
     */
    private fun lineJson(invoiceId: String, line: DraftLine, type: String, frozenCost: Double? = null): JSONObject {
        val o = JSONObject()
        o.put("id", "line-" + java.util.UUID.randomUUID().toString())
        o.put("invoice_id", invoiceId)
        o.put("product_id", line.productId ?: JSONObject.NULL)
        o.put("product_name", line.productName)
        o.put("unit", line.unit ?: JSONObject.NULL)
        o.put("qty", line.qty)
        o.put("price", line.price)
        o.put("total", line.netTotal)
        o.put("unit_cost", frozenCost ?: lineUnitCost(type, line.productId, line.unitFactor, line.price, line.unitCost))
        o.put("unit_factor", line.unitFactor)
        // **خصم السطر بيتحفظ على البند ومتجمد**: البند اللي بلا خصم صفه يفضل بنفس الحقول القديمة
        // بالحرف، والفواتير القديمة مجموعها ما بيتغيّرش.
        if (line.discountKind != null && line.discountValue > 0.0) {
            o.put("discount_kind", line.discountKind)
            o.put("discount_value", Money.round2(line.discountValue))
            o.put("discount_amount", line.discountAmount)
        }
        line.promoName?.takeIf { it.isNotBlank() }?.let { o.put("promo_name", it) }
        if (line.promoSaved > 0.0) o.put("promo_saved", Money.round2(line.promoSaved))
        o.put("created_at", nowIso())
        // التاريخ بيتكتب لو موجود بس: البنود اللي مالها تاريخ بتفضل زي ما هي بالحرف.
        line.expiry?.trim()?.takeIf { it.isNotEmpty() }?.let { o.put("expiry_date", it) }
        return o
    }

    private fun nowIso(): String = Instant.now().toString()

    /** أضف صف لجدول في ملف النسخة الاحتياطية: تشنك جديد في الآخر. */
    private fun appendRow(tbl: String, row: JSONObject) {
        // **جدول جديد على ملف مفيهوش الجدول ده**: يتضاف لترتيب الملف، وإلا الصف يتكتب في القاعدة
        // ويغيب عن التصدير — يعني قايمة أسعار اتعملت في البرنامج تختفي من النسخة.
        val order = tableOrder()
        if (!order.contains(tbl)) putMeta("table_order", JSONArray(order + tbl).toString())
        val seq = ((sql.query("SELECT COALESCE(MAX(seq), -1) FROM chunks WHERE tbl = ?", listOf(tbl))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: -1) + 1
        val bytes = row.toString().toByteArray(Charsets.UTF_8)
        val out = java.io.ByteArrayOutputStream(bytes.size / 4 + 64)
        GZIPOutputStream(out, 1 shl 15).use { it.write(bytes) }
        sql.exec(
            "INSERT INTO chunks(tbl, seq, rows, data) VALUES(?,?,?,?)",
            listOf(tbl, seq, 1, out.toByteArray()),
        )
        if (tbl == "invoices") {
            sql.exec("INSERT OR REPLACE INTO invoice_raw(id, chunk, idx) VALUES(?,?,0)", listOf(row.optString("id"), seq))
        }
        if (tbl == "invoice_items") {
            val inv = row.optString("invoice_id", "")
            if (inv.isNotEmpty()) sql.exec("INSERT INTO item_chunk(invoice_id, seq) VALUES(?,?)", listOf(inv, seq))
        }
    }

    /**
     * **استبدال صفوف جدول في الملف** (للتعديل): بنقرا كل تشنكات الجدول، بنشيل اللي بيتطابق مع
     * الشرط، وبنكتب اللي فاضل + الصفوف الجديدة. كده الملف المصدَّر بيطابق اللي على الشاشة بالحرف،
     * من غير جداول زيادة ولا صفوف قديمة بتفضل مسجّلة.
     */
    private fun rewriteRows(
        tbl: String,
        drop: (JSONObject) -> Boolean,
        add: List<JSONObject>,
        onlyChunks: Set<Int>? = null,
    ) {
        val kept = ArrayList<JSONObject>()
        for (r in sql.query("SELECT seq, data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(tbl))) {
            val seq = (r[0] as? Number)?.toInt() ?: continue
            if (onlyChunks != null && seq !in onlyChunks) continue
            val text = java.util.zip.GZIPInputStream((r[1] as ByteArray).inputStream(), 1 shl 15)
                .reader(Charsets.UTF_8).readText()
            val arr = JSONArray("[" + text + "]")
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                if (!drop(o)) kept.add(o)
            }
        }
        kept.addAll(add)
        if (onlyChunks == null) {
            sql.exec("DELETE FROM chunks WHERE tbl = ?", listOf(tbl))
        } else {
            for (seq in onlyChunks) sql.exec("DELETE FROM chunks WHERE tbl = ? AND seq = ?", listOf(tbl, seq))
        }
        if (tbl == "invoices" && onlyChunks == null) sql.exec("DELETE FROM invoice_raw")
        // لما بنعيد كتابة تشنكات بعينها بس، الأرقام الجديدة بتبدأ بعد آخر رقم موجود عشان ما تتصادمش.
        var seq = if (onlyChunks == null) 0 else ((sql.query(
            "SELECT COALESCE(MAX(seq), -1) FROM chunks WHERE tbl = ?",
            listOf(tbl),
        ).firstOrNull()?.get(0) as? Number)?.toInt() ?: -1) + 1
        var idx = 0
        var buf = StringBuilder(1 shl 20)
        fun flush() {
            if (idx == 0) return
            val bytes = buf.toString().toByteArray(Charsets.UTF_8)
            val out = java.io.ByteArrayOutputStream(bytes.size / 4 + 64)
            GZIPOutputStream(out, 1 shl 15).use { it.write(bytes) }
            sql.exec("INSERT INTO chunks(tbl, seq, rows, data) VALUES(?,?,?,?)", listOf(tbl, seq, idx, out.toByteArray()))
            seq++
            idx = 0
            buf = StringBuilder(1 shl 20)
        }
        for (o in kept) {
            if (idx > 0) buf.append(',')
            buf.append(o.toString())
            if (tbl == "invoices") {
                sql.exec("INSERT OR REPLACE INTO invoice_raw(id, chunk, idx) VALUES(?,?,?)", listOf(o.optString("id"), seq, idx))
            }
            idx++
            if (buf.length >= (1 shl 20)) flush()
        }
        flush()
    }

    /**
     * المخزون: الفرق بيتكتب على `products.qty` **و**على صف الصنف في الملف المصدَّر، عشان اللي
     * بيطلع في النسخة الاحتياطية يطابق اللي على الجهاز.
     */
    private fun applyStock(type: String, lines: List<DraftLine>, sign: Double) {
        val dir = stockSign(type) * sign
        for (l in lines) {
            val pid = l.productId ?: continue
            val delta = Money.round2(dir * l.qty * l.unitFactor)
            if (delta == 0.0) continue
            sql.exec("UPDATE products SET qty = COALESCE(qty,0) + ? WHERE id = ?", listOf(delta, pid))
            val q = sql.query("SELECT COALESCE(qty,0) FROM products WHERE id = ? LIMIT 1", listOf(pid)).firstOrNull()
            val qty = (q?.get(0) as? Number)?.toDouble() ?: continue
            updateRowInChunks("products", pid) { it.put("qty", qty) }
        }
    }

    /** تعديل صف واحد في ملف النسخة الاحتياطية (تشنكات الجدول بتتقرا وتتكتب زي ما هي). */
    private fun updateRowInChunks(tbl: String, id: String, mutate: (JSONObject) -> Unit) {
        for (r in sql.query("SELECT seq, data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(tbl))) {
            val seq = (r[0] as? Number)?.toInt() ?: continue
            val text = java.util.zip.GZIPInputStream((r[1] as ByteArray).inputStream(), 1 shl 15)
                .reader(Charsets.UTF_8).readText()
            val arr = JSONArray("[" + text + "]")
            var hit = false
            val rows = ArrayList<JSONObject>(arr.length())
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                if (o.optString("id") == id) {
                    mutate(o)
                    hit = true
                }
                rows.add(o)
            }
            if (!hit) continue
            val bytes = rows.joinToString(",") { it.toString() }.toByteArray(Charsets.UTF_8)
            val out = java.io.ByteArrayOutputStream(bytes.size / 4 + 64)
            GZIPOutputStream(out, 1 shl 15).use { it.write(bytes) }
            sql.exec("UPDATE chunks SET data = ?, rows = ? WHERE tbl = ? AND seq = ?", listOf(out.toByteArray(), rows.size, tbl, seq))
            return
        }
    }

    /** بلوك الحساب المحفوظ على المستند — بيتكتب من السلسلة بعد الحساب، فالشاشة والورق رقم واحد. */
    private fun writeBlock(id: String) {
        val r = sql.query(
            """SELECT COALESCE(total,0), COALESCE(previous,0), COALESCE(balance_after,0),
                      COALESCE(paid_shown,0), COALESCE(remaining,0), COALESCE(party_effect,0), COALESCE(type,'')
               FROM invoices WHERE id = ? LIMIT 1""",
            listOf(id),
        ).firstOrNull() ?: return
        val total = (r[0] as? Number)?.toDouble() ?: 0.0
        val previous = (r[1] as? Number)?.toDouble() ?: 0.0
        val current = (r[2] as? Number)?.toDouble() ?: 0.0
        val paid = (r[3] as? Number)?.toDouble() ?: 0.0
        val remaining = (r[4] as? Number)?.toDouble() ?: 0.0
        val effect = (r[5] as? Number)?.toDouble() ?: 0.0
        val isReturn = isReturnType(r[6] as? String ?: "")
        val block = JSONObject()
        block.put("previous", previous)
        block.put("effect", effect)
        block.put("total", total)
        block.put("grand", Money.round2(previous + if (isReturn) -total else total))
        block.put("paid", paid)
        block.put("remaining", remaining)
        block.put("current", current)
        block.put("saved_at", nowIso())
        sql.exec("UPDATE invoices SET balance_block = ? WHERE id = ?", listOf(block.toString(), id))
        // ونفس البلوك في الملف المصدَّر
        val raw = sql.query("SELECT chunk, idx FROM invoice_raw WHERE id = ? LIMIT 1", listOf(id)).firstOrNull()
            ?: return
        val seq = (raw[0] as? Number)?.toInt() ?: return
        val idx = (raw[1] as? Number)?.toInt() ?: return
        val row = sql.query("SELECT data FROM chunks WHERE tbl = 'invoices' AND seq = ?", listOf(seq)).firstOrNull()
            ?: return
        val text = java.util.zip.GZIPInputStream((row[0] as ByteArray).inputStream(), 1 shl 15)
            .reader(Charsets.UTF_8).readText()
        val arr = JSONArray("[" + text + "]")
        if (idx < 0 || idx >= arr.length()) return
        val obj = arr.getJSONObject(idx)
        if (obj.optString("id") != id) return
        obj.put("balance_block", block)
        // استبدال الصف الواحد في التشنك بتاعه
        val parts = ArrayList<JSONObject>()
        for (i in 0 until arr.length()) parts.add(if (i == idx) obj else arr.getJSONObject(i))
        replaceChunk(seq, parts)
    }

    private fun replaceChunk(seq: Int, rows: List<JSONObject>) {
        val text = rows.joinToString(",") { it.toString() }
        val bytes = text.toByteArray(Charsets.UTF_8)
        val out = java.io.ByteArrayOutputStream(bytes.size / 4 + 64)
        GZIPOutputStream(out, 1 shl 15).use { it.write(bytes) }
        sql.exec("UPDATE chunks SET data = ?, rows = ? WHERE tbl = 'invoices' AND seq = ?", listOf(out.toByteArray(), rows.size, seq))
        // **الصفوف مكانها ما اتغيّرتش**: بنكتب في `invoice_raw` بس الصفوف اللي معرّفها اتغيّر
        // مكانه. استبدال صف واحد جوه تشنك كان بيعمل INSERT OR REPLACE لكل صفوف التشنك.
        val stored = sql.query("SELECT idx, id FROM invoice_raw WHERE chunk = ?", listOf(seq))
        val at = HashMap<Int, String>(stored.size * 2)
        for (r in stored) at[(r[0] as? Number)?.toInt() ?: continue] = r[1] as? String ?: ""
        for (i in rows.indices) {
            val id = rows[i].optString("id")
            if (at[i] == id) continue
            sql.exec("INSERT OR REPLACE INTO invoice_raw(id, chunk, idx) VALUES(?,?,?)", listOf(id, seq, i))
        }
    }

    /**
     * **إضافة فاتورة**: ملف + جداول + مخزون + الحساب كله، في معاملة واحدة.
     * المعرّف بيتولّد بره (مرة واحدة للشاشة) فدوسة مكررة على «احفظ» ما تعملش فاتورتين.
     */
    fun saveInvoice(draft: InvoiceDraft, id: String = java.util.UUID.randomUUID().toString()): String {
        val exists = sql.query("SELECT 1 FROM invoices WHERE id = ? LIMIT 1", listOf(id)).isNotEmpty()
        if (exists) return id
        sql.transaction {
            val number = step("save.number") { reserveInvoiceNumber(draft.type) }
            // **`stock_applied = false`**: الكمية بتتحسب من بنود المستند زي أي مستند مستورد،
            // فمافيش رقم مخزون مخزّن يتناقض مع الملف المصدَّر.
            val obj = invoiceJson(id, number, draft, stockApplied = false, updatedAt = nowIso())
            step("save.append") { appendRow("invoices", obj) }
            step("save.project") { projectInvoice(obj, id) }
            val items = draft.lines.map { lineJson(id, it, draft.type) }
            for (it in items) {
                step("save.append") { appendRow("invoice_items", it) }
                step("save.project") { projectItem(it, it.optString("id")) }
            }
            // **شراء**: تكلفة الصنف على الكارت بتتحدّث فورًا، جوّه نفس المعاملة.
            step("save.cost") { applyPurchaseCost(draft.type, draft.lines) }
            step("save.refund") { syncRefundVoucher(id) }
            step("save.derived") { computeDerivedForInvoice(id) }
            step("save.block") { writeBlock(id) }
            // **الجداول المشتقة في نفس المعاملة** — بعد ما البنود والرصيد اتكتبوا.
            refreshDailyProducts(listOf(cairoDay(draft.createdAt)))
            // **ختم الشركة النشطة** على المستند الجديد (قرار مينا ١ يناير).
            stampCompany("invoices", id)
            logAdd(id, "invoice", "إنشاء", "المستند", null, "اتحفظ")
        }
        return id
    }

    /** سند ردّ الكاش بتاع مرتجع (للعرض والمراجعة) — أو null لو مفيش كاش رجع. */
    fun refundVoucher(invoiceId: String): Triple<String, Double, String>? =
        sql.query(
            "SELECT number, COALESCE(amount,0), COALESCE(direction,'') FROM payments WHERE id = ? LIMIT 1",
            listOf("refund-$invoiceId"),
        ).firstOrNull()?.let {
            Triple(it[0] as? String ?: "", (it[1] as? Number)?.toDouble() ?: 0.0, it[2] as? String ?: "")
        }

    /**
     * **سند ردّ الكاش**: المرتجع اللي بيرجّع كاش بياخد سند في القايمة زي الويب بالحرف.
     * السند ده **مستثنى من كل حساب رصيد** (`id NOT LIKE 'refund-%'`) لأن الكاش محسوب على
     * المستند نفسه في `refund_cash` — نفس قاعدة الويب: الفاتورة هي المسار الوحيد للفلوس،
     * والسند موجود للعرض والمراجعة بس.
     */
    private fun syncRefundVoucher(invoiceId: String) {
        val row = sql.query(
            """SELECT type, COALESCE(party_key, party_id), COALESCE(refund_cash,0),
                      COALESCE(number,''), COALESCE(created_at,''), COALESCE(cairo_day,'')
               FROM invoices WHERE id = ? LIMIT 1""",
            listOf(invoiceId),
        ).firstOrNull() ?: return
        val type = row[0] as? String ?: return
        val partyKey = row[1] as? String
        val refund = (row[2] as? Number)?.toDouble() ?: 0.0
        val invoiceNumber = row[3] as? String ?: ""
        val createdAt = row[4] as? String ?: nowIso()
        val day = row[5] as? String ?: cairoDay(createdAt)
        val voucherId = "refund-$invoiceId"
        val isReturn = type == "sale_return" || type == "purchase_return"
        if (!isReturn || refund <= 0.0 || partyKey.isNullOrBlank()) {
            sql.exec("DELETE FROM payments WHERE id = ?", listOf(voucherId))
            return
        }
        val partyType = if (type == "purchase_return") "supplier" else "customer"
        // صرف للعميل في مرتجع البيع، وقبض من المورد في مرتجع الشراء.
        val direction = if (type == "purchase_return") "in" else "out"
        val draft = VoucherDraft(
            partyType = partyType,
            partyId = partyKey,
            amount = refund,
            method = "cash",
            direction = direction,
            invoiceId = invoiceId,
            createdAt = createdAt,
            notes = "ردّ كاش مرتجع $invoiceNumber",
        )
        val exists = sql.query("SELECT 1 FROM payments WHERE id = ? LIMIT 1", listOf(voucherId)).isNotEmpty()
        val number = if (exists) {
            sql.query("SELECT number FROM payments WHERE id = ? LIMIT 1", listOf(voucherId))
                .firstOrNull()?.get(0) as? String ?: nextVoucherNumber(draft)
        } else {
            nextVoucherNumber(draft)
        }
        val obj = voucherJson(voucherId, number, draft)
        obj.put("cairo_day", day)
        if (exists) {
            val seq = chunkOf("payments", voucherId)
            if (seq != null) {
                rewriteRows("payments", { it.optString("id") == voucherId }, listOf(obj), setOf(seq))
            } else {
                appendRow("payments", obj)
            }
        } else {
            appendRow("payments", obj)
        }
        projectPayment(obj, voucherId)
    }

    /** **تعديل فاتورة**: نفس المعرّف والرقم والتاريخ، والبنود والمخزون بيتظبطوا بالفرق. */
    fun updateInvoice(id: String, draft: InvoiceDraft): Boolean {
        val old = sql.query(
            "SELECT number, created_at, COALESCE(stock_applied,0), COALESCE(type,'') FROM invoices WHERE id = ? LIMIT 1",
            listOf(id),
        ).firstOrNull() ?: return false
        val number = old[0] as? String ?: return false
        val createdAt = old[1] as? String ?: draft.createdAt
        val stockApplied = ((old[2] as? Number)?.toInt() ?: 0) != 0
        val oldType = old[3] as? String ?: draft.type
        val oldLines = sql.query(
            "SELECT product_id, product_name, unit, qty, price, COALESCE(unit_factor,1), " +
                "discount_kind, COALESCE(discount_value,0), promo_name, COALESCE(promo_saved,0) " +
                "FROM invoice_items WHERE invoice_id = ?",
            listOf(id),
        ).map {
            DraftLine(
                productId = it[0] as? String,
                productName = it[1] as? String ?: "",
                unit = it[2] as? String,
                qty = (it[3] as? Number)?.toDouble() ?: 0.0,
                price = (it[4] as? Number)?.toDouble() ?: 0.0,
                unitFactor = (it[5] as? Number)?.toDouble() ?: 1.0,
                discountKind = it[6] as? String,
                discountValue = (it[7] as? Number)?.toDouble() ?: 0.0,
                promoName = it[8] as? String,
                promoSaved = (it[9] as? Number)?.toDouble() ?: 0.0,
            )
        }
        val oldParty = sql.query("SELECT party_id FROM invoices WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? String
        val beforeSnapshot = invoiceSnapshot(id)
        // **التكلفة بتتثبت وقت البيع**: تعديل فاتورة بيع بيسيب تكلفة البند زي ما اتحفظت،
        // إلا لو المستخدم كتب تكلفة بنفسه. البند اللي تكلفته كانت صفر بتتكمل من الكارت/آخر شراء.
        val oldCosts = sql.query(
            "SELECT COALESCE(product_id,''), COALESCE(unit_cost,0) FROM invoice_items WHERE invoice_id = ?",
            listOf(id),
        ).mapNotNull { r ->
            val pid = r[0] as? String ?: ""
            if (pid.isBlank()) null else pid to ((r[1] as? Number)?.toDouble() ?: 0.0)
        }.toMap()
        val saleType = draft.type == "cash_sale" || draft.type == "credit_sale" || draft.type == "sale_return"
        sql.transaction {
            // المخزون القديم يرجع مكانه قبل ما الجديد يتحسب
            step("upd.stock.old") { if (stockApplied) applyStock(oldType, oldLines, -1.0) }
            // **تاريخ المستند ثابت بعد الحفظ** (قرار محاسبي قديم، مؤكد ٢ يناير ٢٠٢٧): التعديل
            // ما بيغيّرش `created_at` — الحركة تفضل في يومها، والكشف والتقارير ما بيتحركوش.
            // الشاشة هي اللي بقت تقول ده (الخانة مقفولة في وضع التعديل) بدل ما تكدب على المستخدم.
            val obj = invoiceJson(id, number, draft.copy(createdAt = createdAt), stockApplied = stockApplied, updatedAt = nowIso())
            val invChunk = sql.query("SELECT chunk FROM invoice_raw WHERE id = ? LIMIT 1", listOf(id))
                .firstOrNull()?.get(0) as? Number
            step("upd.rewrite") { rewriteRows("invoices", { it.optString("id") == id }, listOf(obj), invChunk?.let { setOf(it.toInt()) }) }
            step("upd.project") { projectInvoice(obj, id) }
            val items = draft.lines.map { l ->
                // **الشاشة بتبعت `COALESCE(unit_cost,0)`** فالسطر اللي مالوش تكلفة بيوصل صفر مش
                // `null` — والشرط القديم (`unitCost == null`) ما كانش بيتحقق أبدًا، فالتكلفة كانت
                // بتتقري من كارت الصنف النهاردة وربح الفاتورة القديمة بيتغيّر.
                val stored = if (saleType) oldCosts[l.productId]?.takeIf { it > 0 } else null
                val given = l.unitCost ?: 0.0
                when {
                    given > 0.0 -> lineJson(id, l, draft.type)                 // المستخدم كتب تكلفة
                    stored != null -> lineJson(id, l, draft.type, frozenCost = stored) // المخزّنة
                    saleType -> lineJson(id, l, draft.type, frozenCost = 0.0)   // مفيش مخزّنة إلى صفر
                    else -> lineJson(id, l, draft.type)
                }
            }
            val itemChunks = sql.query("SELECT DISTINCT seq FROM item_chunk WHERE invoice_id = ?", listOf(id))
                .mapNotNull { (it[0] as? Number)?.toInt() }.toSet()
            step("upd.rewrite") { rewriteRows("invoice_items", { it.optString("invoice_id") == id }, items, itemChunks) }
            for (seq in itemChunks) sql.exec("DELETE FROM item_chunk WHERE invoice_id = ? AND seq = ?", listOf(id, seq))
            sql.exec("DELETE FROM invoice_items WHERE invoice_id = ?", listOf(id))
            for (it in items) projectItem(it, it.optString("id"))
            // المستند اللي كميته متسجّلة جوه `products.qty` بيتظبط بالفرق؛ اللي كميته بتتحسب من
            // بنوده (زي كل المستورد) مفيش حاجة تتظبط فيه.
            step("upd.stock.new") { if (stockApplied) applyStock(draft.type, draft.lines, 1.0) }
            refreshDailyProducts(listOf(cairoDay(createdAt)))
            // **شراء**: تكلفة الصنف على الكارت بتتحدّث مع التعديل كمان.
            // **شراء**: تكلفة الصنف على الكارت بتتحدّث مع التعديل كمان.
            // **والنوع القديم كمان** (٢ يناير ٢٠٢٧): تعديل فاتورة شراء لنوع تاني كان بيسيب
            // الصنف على سعر شراء مش موجود؛ والأصناف اللي كانت في الشراء وشالت من التعديل
            // كانت بتفضل على سعرها. الاتنين بيتظبطوا هنا.
            step("upd.cost") {
                val touched = ArrayList<String>()
                if (oldType == "purchase") touched.addAll(oldLines.mapNotNull { it.productId })
                if (draft.type == "purchase") touched.addAll(draft.lines.mapNotNull { it.productId })
                if (touched.isNotEmpty()) refreshPurchaseCost(touched)
            }
            step("upd.refund") { syncRefundVoucher(id) }
            // **الطرف القديم والصنف القديم كمان**: تعديل فاتورة ممكن يغيّر طرفها أو أصنافها،
            // وساعتها القديم لازم يتظبط وإلا رصيده وكميته يفضلوا على الرقم الغلط.
            step("upd.derived") {
                recomputeAffected(
                    listOf(id),
                    listOf(oldParty, draft.partyId),
                    oldLines.mapNotNull { it.productId } + draft.lines.mapNotNull { it.productId },
                    listOf(oldType to number, draft.type to number),
                )
            }
            step("upd.block") { writeBlock(id) }
            logInvoiceChanges(id, beforeSnapshot, invoiceSnapshot(id))
        }
        return true
    }

    /**
     * **سلسلة الحساب** بنفس قاعدة الويب بالحرف (`invoiceBalance` في accounting.ts):
     *
     * - الحركات = مستندات الطرف (بيع آجل/نقدي/مشتريات + مرتجعاتها) بأثر `total - المدفوع`،
     *   والمرتجع بأثره هو؛ + السندات اللي تخص الطرف (طرفها هو، أو مربوطة بفاتورة من فواتيرها)
     *   واتجاهها ناحية الطرف.
     * - الترتيب: بالتاريخ، وفي نفس اللحظة المستندات قبل السندات، والمستندات برقمها لو الاتنين
     *   ليهم رقم وإلا بالمعرّف — نفس `isLaterThan` والكشف.
     * - «الحساب السابق» = الافتتاحي + كل اللي قبله في الترتيب.
     * - «الرصيد بعد الفاتورة» = السابق + أثر الفاتورة + السندات اللي بعدها (بنفس لحظتها كمان)،
     *   ما عدا السندات اللي أثر الفاتورة حسبها خلاص (المربوطة بيها) عشان ما نخصمهمش مرتين.
     */
    private fun computeBalanceChain(partyKey: String? = null) {
        data class Move(val id: String, val at: Long, val isInvoice: Boolean, val tail: Long?, val delta: Double)

        val opening = HashMap<String, Double>()
        val kind = HashMap<String, String>()
        for (r in sql.query(
            "SELECT id, COALESCE(kind,'customer'), COALESCE(opening_balance,0) FROM parties" +
                (if (partyKey == null) "" else " WHERE id = ?"),
            if (partyKey == null) emptyList() else listOf(partyKey),
        )) {
            val pid = r[0] as? String ?: continue
            kind[pid] = r[1] as? String ?: "customer"
            opening[pid] = (r[2] as? Number)?.toDouble() ?: 0.0
        }

        val moves = HashMap<String, ArrayList<Move>>()
        val partyOf = HashMap<String, String>()
        /** سند إلى الفاتورة المربوط بيها (لحساب اللي بعد موضع الفاتورة). */
        val voucherInvoice = HashMap<String, String>()
        val effect = HashMap<String, Double>()

        for (r in sql.query(
            """SELECT id, party_id, COALESCE(type,''), COALESCE(total,0), COALESCE(paid,0),
                      COALESCE(party_effect,0), COALESCE(created_ms,0), COALESCE(number_tail,-1),
                      payment_recorded
               FROM invoices WHERE COALESCE(kept,1) = 1""" +
                (if (partyKey == null) "" else " AND party_key = ?"),
            if (partyKey == null) emptyList() else listOf(partyKey),
        )) {
            val id = r[0] as? String ?: continue
            val pid = r[1] as? String
            val type = r[2] as? String ?: ""
            val total = (r[3] as? Number)?.toDouble() ?: 0.0
            val paidRaw = (r[4] as? Number)?.toDouble() ?: 0.0
            val eff = (r[5] as? Number)?.toDouble() ?: 0.0
            val at = (r[6] as? Number)?.toLong() ?: 0L
            val tail = (r[7] as? Number)?.toLong() ?: -1L
            if (pid == null) continue
            val isReturn = type == "sale_return" || type == "purchase_return"
            val isMain = type == "credit_sale" || type == "cash_sale" || type == "purchase"
            if (!isReturn && !isMain) continue
            partyOf[id] = pid
            effect[id] = eff
            // **المدفوع اللي بيتحسب هو `paidOnInvoice` مش العمود المخزّن**: العمود بيتقصّ عند صفر،
            // ففاتورة بإجمالي سالب (خصم/تسوية) كانت بتحرّك الحساب بإجماليها السالب كله.
            val recorded = (r[8] as? Number)?.toInt()?.let { it != 0 }
            val paid = paidOnInvoice(type, total, paidRaw, recorded)
            val delta = if (isReturn) eff else Money.round2(total - paid)
            moves.getOrPut(pid) { ArrayList() }.add(Move(id, at, true, if (tail < 0) null else tail, delta))
        }

        // السندات المربوطة بفاتورة بتدخل السلسلة كحركة عادية. **ما تتستثناش من «السندات اللي
        // بعده»**: أثر الفاتورة = `total - paid` والعمود `paid` ما بيتكتبش فيه السند المربوط
        // (`saveVoucher` بيكتب في `payments` بس)، فاستثناؤه كان بيخلّي «الحساب الحالي» ينقص
        // بقيمة السند والسلسلة تقفز في المستند اللي بعده.
        for (r in sql.query(
            """SELECT id, COALESCE(party_type,''), party_id, invoice_id, direction,
                      COALESCE(created_ms,0), COALESCE(voucher_delta,0)
               FROM payments WHERE id NOT LIKE 'refund-%'""" +
                (if (partyKey == null) "" else " AND party_key = ?"),
            if (partyKey == null) emptyList() else listOf(partyKey),
        )) {
            val id = r[0] as? String ?: continue
            val ptype = r[1] as? String ?: ""
            val direct = r[2] as? String
            val invoiceId = r[3] as? String
            val direction = r[4] as? String
            val at = (r[5] as? Number)?.toLong() ?: 0L
            val delta = (r[6] as? Number)?.toDouble() ?: 0.0
            val side = if (ptype == "supplier") "supplier" else "customer"
            val owner = direct ?: invoiceId?.let { partyOf[it] } ?: continue
            if ((kind[owner] ?: "customer") != side) continue
            // **سندات الفاتورة نفسها** (١ يناير ٢٠٢٧): بتتجمع بالفاتورة اللي مربوطة بيها عشان
            // «الحساب الحالي» بتاعها يبقى بعد دفعها هي — مش بعد دفع فاتورة تانية.
            if (invoiceId != null) voucherInvoice[id] = invoiceId
            moves.getOrPut(owner) { ArrayList() }.add(Move(id, at, false, null, delta))
        }

        for ((pid, list) in moves) {
            list.sortWith(Comparator { a, b ->
                if (a.at != b.at) return@Comparator a.at.compareTo(b.at)
                if (a.isInvoice != b.isInvoice) return@Comparator if (a.isInvoice) -1 else 1
                if (a.tail != null && b.tail != null && a.tail != b.tail) return@Comparator a.tail.compareTo(b.tail)
                a.id.compareTo(b.id)
            })
            // **سندات كل فاتورة اللي بعد موضعها بس** (عيب ٥١، ١ يناير ٢٠٢٧): السند المربوط
            // بتاريخ **قبل** الفاتورة بيكون داخل `before` أصلاً؛ جمعه تاني هنا كان بيخصمه
            // مرتين والرصيد يطلع أقل من الحقيقة (وممكن سالب على ورقة).
            val ownAfter = HashMap<Int, Double>()
            run {
                val ahead = HashMap<String, Double>()
                for (k in list.indices.reversed()) {
                    val mv = list[k]
                    if (!mv.isInvoice) {
                        voucherInvoice[mv.id]?.let { owner ->
                            ahead[owner] = (ahead[owner] ?: 0.0) + mv.delta
                        }
                    } else {
                        ownAfter[k] = ahead[mv.id] ?: 0.0
                    }
                }
            }
            var running = opening[pid] ?: 0.0
            for (i in list.indices) {
                val m = list[i]
                val before = Money.round2(running)
                running = Money.round2(running + m.delta)
                if (!m.isInvoice) continue
                // **«الحساب الحالي» = السابق + أثر المستند + سندات المستند ده اللي بعده**.
                // قبل كده كان بياخد **كل** السندات اللي بعده، فسند مربوط بفاتورة تانية كان
                // بيتحسب هنا كمان: فاتورة ١٠٠٠ وسند ٤٠٠ على فاتورة تانية كانت بتطلع
                // «مدفوع ٤٠٠» و«الباقي على الفاتورة ١٠٠٠» في نفس الشاشة ونفس الورقة.
                // (عيب فلوس، ١ يناير ٢٠٢٧). دلوقتي الخمسة سطور بتقفل: السابق + الفاتورة -
                // المدفوع = الحالي، والحالي - السابق = الباقي على الفاتورة.
                val after = ownAfter[i] ?: 0.0
                val current = Money.round2(before + (effect[m.id] ?: 0.0) + after)
                sql.exec(
                    "UPDATE invoices SET previous = ?, balance_after = ? WHERE id = ?",
                    listOf(before, current, m.id),
                )
            }
        }

        // **البلوك المحفوظ بيتحدّث مع السلسلة**: أرقامه لحظة الحفظ، وأي تغيير بعدها (سند أو مرتجع)
        // لازم يتحرك في المستندات اللي بعده — وإلا الشاشة تقول رقم والقايمة تقول رقم.
        // وبيتكتب كمان في **صف المستند في الملف**، لأن التصدير بياخد الصفوف زي ما هي.
        val tBlocks = System.nanoTime()
        val blocksByChunk = HashMap<Int, MutableMap<String, String>>()
        // **استعلام واحد** للطرف كله: أعمدة المستند + مكانه في الملف. قبل كده كان استعلامين لكل
        // فاتورة على حدة (٢٠٠٠ فاتورة = ٤٠٠٠ استعلام في حفظ واحد).
        for (r in sql.query(
            """SELECT i.id, i.balance_block, COALESCE(i.total,0), COALESCE(i.previous,0),
                      COALESCE(i.balance_after,0), COALESCE(i.paid_shown,0), COALESCE(i.remaining,0),
                      COALESCE(i.type,''), ir.chunk
               FROM invoices i JOIN invoice_raw ir ON ir.id = i.id
               WHERE i.balance_block IS NOT NULL""" +
                (if (partyKey == null) "" else " AND i.party_key = ?"),
            if (partyKey == null) emptyList() else listOf(partyKey),
        )) {
            val id = r[0] as? String ?: continue
            val raw = r[1] as? String ?: continue
            val total = (r[2] as? Number)?.toDouble() ?: 0.0
            val previous = (r[3] as? Number)?.toDouble() ?: 0.0
            val current = (r[4] as? Number)?.toDouble() ?: 0.0
            val paid = (r[5] as? Number)?.toDouble() ?: 0.0
            val remaining = (r[6] as? Number)?.toDouble() ?: 0.0
            val isReturn = isReturnType(r[7] as? String ?: "")
            val seq = (r[8] as? Number)?.toInt() ?: continue
            val block = try { JSONObject(raw) } catch (e: Exception) { continue }
            block.put("previous", previous)
            block.put("current", current)
            block.put("paid", paid)
            block.put("remaining", remaining)
            // **الإجمالي الكلي = السابق + إجمالي الفاتورة** (والمرتجع بالسالب) — يفضل متسق مهما اتحرك السابق.
            block.put("grand", Money.round2(previous + if (isReturn) -total else total))
            val text = block.toString()
            // **البلوك اللي ما اتغيّرش ما بيتكتبش تاني**: حفظ فاتورة جديدة في آخر الكشف مش
            // بيحرّك بلوكات اللي قبلها، فما فيش سبب نعيد كتابة تشنكاتهم في الملف.
            if (text == raw) continue
            sql.exec("UPDATE invoices SET balance_block = ? WHERE id = ?", listOf(text, id))
            blocksByChunk.getOrPut(seq) { HashMap() }[id] = text
        }
        for ((seq, updates) in blocksByChunk) {
            val row = sql.query("SELECT data FROM chunks WHERE tbl = 'invoices' AND seq = ?", listOf(seq)).firstOrNull()
                ?: continue
            val text = java.util.zip.GZIPInputStream((row[0] as ByteArray).inputStream(), 1 shl 15)
                .reader(Charsets.UTF_8).readText()
            val arr = JSONArray("[" + text + "]")
            val parts = ArrayList<JSONObject>(arr.length())
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                val block = updates[o.optString("id")]
                if (block != null) o.put("balance_block", JSONObject(block))
                parts.add(o)
            }
            replaceChunk(seq, parts)
        }
        saveTrace?.invoke("chain.blocks", (System.nanoTime() - tBlocks) / 1_000_000)

        // فاتورة بلا طرف: مفيش حساب سابق، والرصيد بعدها هو أثرها. (في المسار الكامل بس —
        // المسار المقيّد بيظبط مستنداته هو، وإلا كنا بنكتب على كل الجدول في كل حفظ.)
        if (partyKey == null) {
            sql.exec("UPDATE invoices SET previous = 0, balance_after = COALESCE(party_effect,0) WHERE party_id IS NULL")
        }
    }

    /**
     * **ليه في سطور من الملف مش على القاعدة** (٢ يناير ٢٠٢٧): مكرّرة بنفس المعرّف أو بلا معرّف —
     * من عدّاد الاستيراد نفسه، مش تخمين. بيرجع نص فاضي لو السبب مش واحد من الاتنين.
     */
    private fun whyMissing(table: String, missing: Int): String {
        if (missing <= 0) return ""
        val raw = meta("import_dups") ?: return ""
        val o = try { org.json.JSONObject(raw).optJSONObject(table) } catch (e: Exception) { null } ?: return ""
        val dup = o.optInt("dup", 0)
        val idless = o.optInt("idless", 0)
        if (dup + idless == 0) return ""
        val bits = ArrayList<String>()
        if (dup > 0) bits.add("$dup سطر مكرّر بنفس المعرّف")
        if (idless > 0) bits.add("$idless سطر بلا معرّف")
        val explained = if (dup + idless == missing) "" else " (والفرق الباقي $missing)"
        return " — الملف نفسه فيه " + bits.joinToString(" و") + explained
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
        val where = when (table) {
            "customers" -> " WHERE kind = 'customer'"
            "suppliers" -> " WHERE kind = 'supplier'"
            else -> ""
        }
        return (sql.query("SELECT COUNT(*) FROM $real$where").firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }

    fun importCheckLine(): String? = meta("import_check")

    /** **لقياس السرعة بس**: وقت إعادة حساب كل القاعدة (اللي كل حفظ بيعملها). */
    fun derivedPassMs(): Long {
        val t = System.nanoTime()
        computeDerived()
        return (System.nanoTime() - t) / 1_000_000
    }

    /** **لقياس السرعة بس**: وقت الحساب الكامل بالدفعات (المسار اللي بيمشي على القواعد الكبيرة). */
    fun derivedChunkedMs(): Long {
        val t = System.nanoTime()
        recomputeAllChunked()
        return (System.nanoTime() - t) / 1_000_000
    }

    /**
     * **المخزون من مكان واحد** — نفس المعادلات بتخدم المسارين:
     * - `invoiceId = null`: كل الأصناف (استيراد، عمليات هيكلية، زر «أعد الحساب»).
     * - `invoiceId = "..."`: أصناف مستند واحد بس (بعد حفظ/تعديل مستند).
     *
     * المعروض = المخزّن + صافي حركة المستندات اللي لسه ما اتطبقتش على الرقم المخزّن
     * (`stock_applied = true` مستبعدة عشان ما نعدّش مرتين)، وقاعدة العدّ المعتمد: حركة
     * المستندات اللي **بعد** آخر جرد فقط، ولو الصنف ما اتجردش: حركة كل المستندات.
     *
     * الفرق الوحيد بين المسارين: مسار المستند ما بيلمسش `count_ms` — تاريخ آخر جرد
     * مش بيتغير لما مستند يتعدّل.
     */
    private fun recomputeStock(productIds: Collection<String>? = null) {
        // `null` = كل الأصناف (استيراد/عمليات هيكلية) · قايمة = الأصناف اللي اتغيّرت بس.
        val ids = productIds?.distinct()
        if (ids != null && ids.isEmpty()) return
        val scope = if (ids == null) "" else
            "\n               WHERE " + ids.chunked(400).joinToString(" OR ") { c -> "id IN (" + c.joinToString(",") { "?" } + ")" }
        val args: List<Any?> = ids ?: emptyList<Any?>()
        sql.exec(
            """UPDATE products SET qty_delta = COALESCE((
                 SELECT SUM((CASE WHEN i.type IN ('purchase','sale_return') THEN 1 ELSE -1 END)
                            * COALESCE(t.qty, 0) * COALESCE(t.unit_factor, 1))
                 FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
                 WHERE t.product_id = products.id AND COALESCE(i.stock_applied, 0) = 0
               ), 0)$scope""",
            args,
        )
        if (ids == null) {
            sql.exec(
                """UPDATE products SET count_ms = (
                     SELECT MAX(m.created_ms) FROM stock_movements m
                     WHERE m.product_id = products.id AND m.kind = 'count'
                   )"""
            )
        }
        sql.exec(
            """UPDATE products SET delta_after_count = COALESCE((
                 SELECT SUM((CASE WHEN i.type IN ('purchase','sale_return') THEN 1 ELSE -1 END)
                            * COALESCE(t.qty, 0) * COALESCE(t.unit_factor, 1))
                 FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
                 WHERE t.product_id = products.id AND COALESCE(i.stock_applied, 0) = 0
                   AND (products.count_ms IS NULL OR COALESCE(i.created_ms, 0) > products.count_ms)
               ), 0)$scope""",
            args,
        )
        sql.exec(
            """UPDATE products SET qty_on_hand = COALESCE(qty, 0) + COALESCE(
                 CASE WHEN count_ms IS NULL THEN qty_delta ELSE delta_after_count END, 0)$scope""",
            args,
        )
    }

    /** **حد الأمان**: فوق عدد المستندات ده الحساب الكامل ما يشتغلش — يرمي استثناء واضح بدل OOM. */
    var derivedMaxInvoices: Int = 50_000

    /** **الرسالة اللي بتظهر للمستخدم** لما البيانات كبيرة والحساب بيمشي على مراحل. */
    val BIG_DATA_NOTICE = "البيانات كبيرة — بيتم الحساب على مراحل، ده بياخد شوية دقايق مرة واحدة."

    /** الشاشة بتحط هنا اللي يعرض الرسالة (توست/سطر تقدّم). مش إلزامي. */
    var onBigDataNotice: ((String) -> Unit)? = null

    /** الحساب الكامل اتوقف لأنه كبير: المستندات عدّت حد الأمان. */
    class DerivedTooLarge(val invoices: Int, val limit: Int) : RuntimeException(
        "الحساب الكامل اتوقف: $invoices مستند أكبر من حد الأمان ($limit). " +
            "البيانات كبيرة — بيتم الحساب بالدفعات على مراحل، ده بياخد شوية دقايق مرة واحدة.",
    )

    /** **المسار الآمن**: صغير إلى حساب كامل · كبير إلى حساب بالدفعات. كل مسار غير الحفظ بيمر من هنا. */
    private fun derivedSafe(onProgress: (Int, Int) -> Unit = { _, _ -> }) {
        val n = countInvoices()
        if (n > derivedMaxInvoices) {
            // المستخدم لازم يعرف إن البرنامج شغال مش واقف.
            onBigDataNotice?.invoke(BIG_DATA_NOTICE)
            recomputeAllChunked(onProgress)
        } else {
            computeDerived()
        }
    }

    private fun computeDerived() {
        val n = countInvoices()
        if (n > derivedMaxInvoices) throw DerivedTooLarge(n, derivedMaxInvoices)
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
                       -- **نفس الشركة** (١ يناير ٢٠٢٧): رقم متساوي في شركتين مش تكرار — ده رقمين
                       -- لمستندين مختلفين، والترقيم بقى لكل شركة لوحده.
                       AND COALESCE(i2.company_id,'main') = COALESCE(i1.company_id,'main')
                       AND (COALESCE(NULLIF(i2.updated_at,''), i2.created_at, '') > COALESCE(NULLIF(i1.updated_at,''), i1.created_at, '')
                            OR (COALESCE(NULLIF(i2.updated_at,''), i2.created_at, '') = COALESCE(NULLIF(i1.updated_at,''), i1.created_at, '') AND i2.id > i1.id))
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
                "UPDATE invoices SET party_effect = ?, effect_side = ? WHERE id = ?",
                listOf(eff?.amount ?: 0.0, eff?.side, id),
            )
        }

        sql.exec(
            """UPDATE invoices SET
                 lines_count = COALESCE((SELECT COUNT(*) FROM invoice_items t WHERE t.invoice_id = invoices.id), 0),
                 lines_sum = COALESCE((SELECT SUM(t.total) FROM invoice_items t WHERE t.invoice_id = invoices.id), 0)"""
        )

        // المخزون: دالة واحدة (شوف recomputeStock) — نفسها اللي بيستخدمها حفظ المستند.
        recomputeStock(null)

        computeInvoiceRemaining()

        for (r in sql.query("SELECT id, party_type, direction, amount FROM payments")) {
            val id = r[0] as? String ?: continue
            // سند ردّ الكاش ما بيحرّكش رصيد: الكاش محسوب على المستند نفسه (refund_cash).
            if (id.startsWith("refund-")) {
                sql.exec("UPDATE payments SET voucher_delta = 0 WHERE id = ?", listOf(id))
                continue
            }
            val partyType = r[1] as? String
            val direction = r[2] as? String
            val amount = (r[3] as? Number)?.toDouble() ?: 0.0
            sql.exec(
                "UPDATE payments SET voucher_delta = ? WHERE id = ?",
                listOf(voucherEffect(partyType, direction, amount), id),
            )
        }

        computeBalanceChain()

        // **رصيد كل طرف** (نفس `partyBalancesExactSql` في local-db.ts): افتتاحي + أثر المستندات
        // المحتفظ بيها + أثر السندات. مصدر واحد، ومفيش شاشة بتحسب رصيد بنفسها.
        sql.exec(
            """UPDATE parties SET balance = COALESCE(opening_balance, 0)
                 + COALESCE((SELECT SUM(i.party_effect) FROM invoices i
                             WHERE i.party_key = parties.id AND COALESCE(i.kept, 1) = 1), 0)
                 + COALESCE((SELECT SUM(y.voucher_delta) FROM payments y
                             WHERE y.party_key = parties.id AND y.id NOT LIKE 'refund-%'), 0)"""
        )

    }

    /**
     * **إعادة حساب اللي اتغيّر بس** — مسار الحفظ (إضافة/تعديل/حذف مستند).
     *
     * المدخل: المستندات اللي اتغيّرت، الأطراف اللي اتأثرت (القديم والجديد)، أصناف البنود
     * (القديمة والجديدة)، ومجموعات (النوع، الرقم) اللي ممكن يكون اتغيّر فيها «المحتفظ بيه».
     * كله جوه نفس المعاملة اللي كتبت الصف — فلو الجهاز اتقفل في النص، إما الحفظ كله حصل
     * أو ولا حاجة.
     *
     * القاعدة الحاكمة: الناتج لازم يطابق [computeDerived] بالحرف. الاختبار `ParityTest`
     * (هارنس الـJVM) بيمشي سلسلة عمليات — إضافة · تعديل · تغيير الطرف · تغيير الصنف · حذف ·
     * مرتجع · سند — بالمسار السريع وبالحساب الكامل، ويقارن كل عمود في كل مستند وكل رصيد
     * وكل كمية. الفرق لازم يكون صفر.
     */
    private fun recomputeAffected(
        invoiceIds: Collection<String>,
        partyKeys: Collection<String?>,
        productIds: Collection<String?>,
        numberGroups: Collection<Pair<String, String>>,
    ) {
        val ids = invoiceIds.distinct()
        val parties = partyKeys.filterNotNull().distinct()
        val products = productIds.filterNotNull().distinct()

        // ١) مفتاح الطرف + «المحتفظ بيه» بين المستندات اللي بنفس النوع والرقم
        for (id in ids) {
            step("d.party_key") { sql.exec("UPDATE invoices SET party_key = party_id WHERE id = ?", listOf(id)) }
        }
        for ((type, number) in numberGroups.distinct()) {
            if (number.isBlank()) continue
            step("d.kept") {
                // **كل شركة لوحدها** (١ يناير ٢٠٢٧): نفس الرقم في شركتين مش تكرار — الترقيم بقى
                // لكل شركة، فمعاملة رقم 00001 في شركة ٢ مش نسخة من 00001 بتاعة شركة ١.
                val groupCompanies = try {
                    sql.query("SELECT DISTINCT COALESCE(company_id, ?) FROM invoices WHERE type = ? AND number = ?",
                        listOf(DEFAULT_COMPANY_ID, type, number)).mapNotNull { it.firstOrNull() as? String }
                } catch (e: Throwable) { listOf(DEFAULT_COMPANY_ID) }
                for (co in groupCompanies) {
                sql.exec("UPDATE invoices SET kept = 1 WHERE type = ? AND number = ? AND COALESCE(company_id, ?) = ?",
                    listOf(type, number, DEFAULT_COMPANY_ID, co))
                sql.exec(
                    """UPDATE invoices SET kept = 0
                       WHERE type = ? AND number = ? AND COALESCE(company_id, ?) = ? AND id NOT IN (
                         SELECT i1.id FROM invoices i1
                         WHERE i1.type = ? AND i1.number = ?
                           AND NOT EXISTS (
                             SELECT 1 FROM invoices i2
                             WHERE i2.type = i1.type AND i2.number = i1.number
                       -- **نفس الشركة** (١ يناير ٢٠٢٧): رقم متساوي في شركتين مش تكرار — ده رقمين
                       -- لمستندين مختلفين، والترقيم بقى لكل شركة لوحده.
                       AND COALESCE(i2.company_id,'main') = COALESCE(i1.company_id,'main')
                               AND (COALESCE(NULLIF(i2.updated_at,''), i2.created_at, '') > COALESCE(NULLIF(i1.updated_at,''), i1.created_at, '')
                                    OR (COALESCE(NULLIF(i2.updated_at,''), i2.created_at, '') = COALESCE(NULLIF(i1.updated_at,''), i1.created_at, '') AND i2.id > i1.id))
                           )
                       )""",
                    listOf(type, number, co, type, number),
                )
                }
            }
        }
        // مستند من غير رقم: مفيش تكرار يتشال
        for (id in ids) {
            sql.exec("UPDATE invoices SET kept = 1 WHERE id = ? AND (number IS NULL OR TRIM(number) = '')", listOf(id))
        }

        // ٢) أثر كل مستند على حساب طرفه + عدد بنوده ومجموعها
        for (id in ids) {
            val inv = step("d.effect") {
                sql.query(
                    "SELECT type, COALESCE(total,0), COALESCE(paid,0), payment_recorded, COALESCE(refund_cash,0) FROM invoices WHERE id = ? LIMIT 1",
                    listOf(id),
                ).firstOrNull()
            }
            if (inv == null) continue
            val eff = invoiceEffect(
                inv[0] as? String,
                (inv[1] as? Number)?.toDouble() ?: 0.0,
                (inv[2] as? Number)?.toDouble() ?: 0.0,
                (inv[3] as? Number)?.toInt()?.let { it != 0 },
                (inv[4] as? Number)?.toDouble() ?: 0.0,
            )
            sql.exec("UPDATE invoices SET party_effect = ?, effect_side = ? WHERE id = ?", listOf(eff?.amount ?: 0.0, eff?.side, id))
            step("d.lines") {
                sql.exec(
                    """UPDATE invoices SET
                         lines_count = COALESCE((SELECT COUNT(*) FROM invoice_items t WHERE t.invoice_id = invoices.id), 0),
                         lines_sum = COALESCE((SELECT SUM(t.total) FROM invoice_items t WHERE t.invoice_id = invoices.id), 0)
                       WHERE id = ?""",
                    listOf(id),
                )
            }
        }

        // ٣) مخزون أصناف البنود اللي اتغيّرت بس (القديمة والجديدة)
        step("d.stock") { recomputeStock(products) }

        // ٤) سندات الأطراف المتأثرة: مفتاح الطرف وأثره
        for (p in parties) {
            step("d.payments.party_key") {
                sql.exec("UPDATE payments SET party_key = party_id WHERE party_id = ? AND (party_key IS NULL OR party_key <> party_id)", listOf(p))
                sql.exec("UPDATE payments SET voucher_delta = 0 WHERE party_key = ? AND id LIKE 'refund-%'", listOf(p))
            }
            val vouchers = step("d.vouchers") {
                sql.query(
                    "SELECT id, party_type, direction, COALESCE(amount,0) FROM payments WHERE party_key = ? AND id NOT LIKE 'refund-%'",
                    listOf(p),
                )
            }
            for (r in vouchers) {
                val vid = r[0] as? String ?: continue
                sql.exec(
                    "UPDATE payments SET voucher_delta = ? WHERE id = ?",
                    listOf(voucherEffect(r[1] as? String, r[2] as? String, (r[3] as? Number)?.toDouble() ?: 0.0), vid),
                )
            }
        }

        // ٥) الباقي وسلسلة الحساب ورصيد كل طرف متأثر
        for (p in parties) {
            step("d.remaining") { computeInvoiceRemaining(p) }
            step("d.chain") { computeBalanceChain(p) }
            step("d.party.balance") {
                sql.exec(
                    """UPDATE parties SET balance = COALESCE(opening_balance, 0)
                         + COALESCE((SELECT SUM(i.party_effect) FROM invoices i
                                     WHERE i.party_key = parties.id AND COALESCE(i.kept, 1) = 1), 0)
                         + COALESCE((SELECT SUM(y.voucher_delta) FROM payments y
                                     WHERE y.party_key = parties.id AND y.id NOT LIKE 'refund-%'), 0)
                       WHERE id = ?""",
                    listOf(p),
                )
            }
        }

        // ٦) مستندات من غير طرف: مفيش سلسلة حساب، والباقي بيتحسب على المستند نفسه بس.
        for (id in ids) {
            val noParty = sql.query("SELECT 1 FROM invoices WHERE id = ? AND party_id IS NULL LIMIT 1", listOf(id)).isNotEmpty()
            if (!noParty) continue
            step("d.remaining.noparty") { computeInvoiceRemaining(null, id) }
            sql.exec("UPDATE invoices SET previous = 0, balance_after = COALESCE(party_effect,0) WHERE id = ?", listOf(id))
        }
            // **أعمار الديون المشتقة**: الطرف اللي اتأثر (فاتورة · سند · تعديل · حذف) يتعاد حسابه.
        refreshPartyDayFor(parties)
}

    /** مستند واحد: نفس إعادة الحساب المقيّدة. */
    private fun computeDerivedForInvoice(invoiceId: String) {
        val head = sql.query(
            "SELECT COALESCE(party_id,''), COALESCE(type,''), COALESCE(number,'') FROM invoices WHERE id = ? LIMIT 1",
            listOf(invoiceId),
        ).firstOrNull()
        if (head == null) {
            derivedSafe()
            return
        }
        val party = (head[0] as? String)?.ifBlank { null }
        val type = head[1] as? String ?: ""
        val number = head[2] as? String ?: ""
        val products = sql.query(
            "SELECT DISTINCT product_id FROM invoice_items WHERE invoice_id = ? AND product_id IS NOT NULL",
            listOf(invoiceId),
        ).mapNotNull { it[0] as? String }
        recomputeAffected(listOf(invoiceId), listOf(party), products, listOf(type to number))
    }

    /** **إعادة الحساب الكاملة** — للاستيراد والعمليات اللي بتغيّر الهيكل، وللزرار اليدوي. */
    fun recomputeAll() {
        sql.transaction { derivedSafe() }
    }

    /**
     * **إعادة الحساب الكامل بدفعات** — نفس [recomputeAll] بالحرف، بس من غير ما كل المستندات
     * تتحمّل في الرام مرة واحدة: أعمدة عامة على استعلامات، وأثر كل مستند صفحة صفحة،
     * وبعدها الحساب طرف ورا طرف. زر التشخيص بيستخدمها، لأن الحساب الكامل على مليون
     * مستند كان بيخلّص الرام (OOM) على التليفون.
     *
     * `onProgress(خلص، الإجمالي)` بيتبعت بعد كل صفحة وكل طرف.
     */
    fun recomputeAllChunked(onProgress: (Int, Int) -> Unit = { _, _ -> }) {
        // ١) الأعمدة اللي بتتحسب لكل المستندات — استعلام واحد لكل خطوة
        sql.exec("UPDATE invoices SET party_key = party_id")
        sql.exec("UPDATE payments SET party_key = party_id")
        sql.exec("UPDATE invoices SET kept = 1")
        sql.exec(
            """UPDATE invoices SET kept = 0
               WHERE number IS NOT NULL AND TRIM(number) <> '' AND id NOT IN (
                 SELECT i1.id FROM invoices i1
                 WHERE i1.number IS NOT NULL AND TRIM(i1.number) <> ''
                   AND NOT EXISTS (
                     SELECT 1 FROM invoices i2
                     WHERE i2.type = i1.type AND i2.number = i1.number
                       -- **نفس الشركة** (١ يناير ٢٠٢٧): رقم متساوي في شركتين مش تكرار — ده رقمين
                       -- لمستندين مختلفين، والترقيم بقى لكل شركة لوحده.
                       AND COALESCE(i2.company_id,'main') = COALESCE(i1.company_id,'main')
                       AND (COALESCE(NULLIF(i2.updated_at,''), i2.created_at, '') > COALESCE(NULLIF(i1.updated_at,''), i1.created_at, '')
                            OR (COALESCE(NULLIF(i2.updated_at,''), i2.created_at, '') = COALESCE(NULLIF(i1.updated_at,''), i1.created_at, '') AND i2.id > i1.id))
                   )
               )""",
        )
        sql.exec(
            """UPDATE invoices SET
                 lines_count = COALESCE((SELECT COUNT(*) FROM invoice_items t WHERE t.invoice_id = invoices.id), 0),
                 lines_sum = COALESCE((SELECT SUM(t.total) FROM invoice_items t WHERE t.invoice_id = invoices.id), 0)""",
        )

        // ٢) أثر كل مستند على حساب طرفه — صفحة صفحة
        val page = 2000
        var offset = 0
        val totalInvoices = countInvoices()
        while (true) {
            val ids = sql.query("SELECT id FROM invoices ORDER BY id LIMIT ? OFFSET ?", listOf(page, offset))
                .mapNotNull { it[0] as? String }
            if (ids.isEmpty()) break
            for (id in ids) {
                val inv = sql.query(
                    "SELECT type, COALESCE(total,0), COALESCE(paid,0), payment_recorded, COALESCE(refund_cash,0) FROM invoices WHERE id = ? LIMIT 1",
                    listOf(id),
                ).firstOrNull() ?: continue
                val eff = invoiceEffect(
                    inv[0] as? String,
                    (inv[1] as? Number)?.toDouble() ?: 0.0,
                    (inv[2] as? Number)?.toDouble() ?: 0.0,
                    (inv[3] as? Number)?.toInt()?.let { it != 0 },
                    (inv[4] as? Number)?.toDouble() ?: 0.0,
                )
                sql.exec(
                    "UPDATE invoices SET party_effect = ?, effect_side = ? WHERE id = ?",
                    listOf(eff?.amount ?: 0.0, eff?.side, id),
                )
            }
            offset += ids.size
            onProgress(offset, totalInvoices)
            if (ids.size < page) break
        }

        // ٣) المخزون — دالة واحدة على كل الأصناف
        recomputeStock(null)

        // ٤) لكل طرف: الباقي، أثر سنداته، سلسلة الحساب، ورصيده
        val parties = sql.query("SELECT id FROM parties ORDER BY id").mapNotNull { it[0] as? String }
        for ((i, p) in parties.withIndex()) {
            computeInvoiceRemaining(p)
            sql.exec("UPDATE payments SET party_key = party_id WHERE party_id = ? AND (party_key IS NULL OR party_key <> party_id)", listOf(p))
            sql.exec("UPDATE payments SET voucher_delta = 0 WHERE party_key = ? AND id LIKE 'refund-%'", listOf(p))
            for (r in sql.query(
                "SELECT id, party_type, direction, COALESCE(amount,0) FROM payments WHERE party_key = ? AND id NOT LIKE 'refund-%'",
                listOf(p),
            )) {
                val vid = r[0] as? String ?: continue
                sql.exec(
                    "UPDATE payments SET voucher_delta = ? WHERE id = ?",
                    listOf(voucherEffect(r[1] as? String, r[2] as? String, (r[3] as? Number)?.toDouble() ?: 0.0), vid),
                )
            }
            computeBalanceChain(p)
            sql.exec(
                """UPDATE parties SET balance = COALESCE(opening_balance, 0)
                     + COALESCE((SELECT SUM(i.party_effect) FROM invoices i
                                 WHERE i.party_key = parties.id AND COALESCE(i.kept, 1) = 1), 0)
                     + COALESCE((SELECT SUM(y.voucher_delta) FROM payments y
                                 WHERE y.party_key = parties.id AND y.id NOT LIKE 'refund-%'), 0)
                   WHERE id = ?""",
                listOf(p),
            )
            onProgress(i + 1, parties.size)
        }

        // ٥) المستندات اللي بلا طرف: الباقي على المستند نفسه
        for (r in sql.query("SELECT id FROM invoices WHERE party_id IS NULL")) {
            val id = r[0] as? String ?: continue
            computeInvoiceRemaining(null, id)
        }
        sql.exec("UPDATE invoices SET previous = 0, balance_after = COALESCE(party_effect,0) WHERE party_id IS NULL")
    }

    data class Line(
        val productName: String,
        val unit: String?,
        val qty: Double,
        val price: Double,
        val total: Double,
        /** الصنف اللي السطر بيتكلم عنه — التعديل لازم يرجّعه للمخزون بنفس الربط. */
        val productId: String? = null,
        /** معامل الوحدة الكبيرة اللي اتكتب بيه السطر (كرتونة × ١٠ …). */
        val unitFactor: Double = 1.0,
        /** التكلفة المثبتة على البند وقت الحفظ — التعديل بيرجّعها زي ما هي. */
        val unitCost: Double = 0.0,
        /** تاريخ صلاحية البند (شراء) — فاضي على البنود اللي مالها تاريخ. */
        val expiry: String? = null,
        /** **خصم السطر** كما هو محفوظ على البند: النوع والقيمة والمبلغ. */
        val discountKind: String? = null,
        val discountValue: Double = 0.0,
        val discountAmount: Double = 0.0,
        /** اسم عرض الكمية اللي اتطبق على السطر. */
        val promoName: String? = null,
        /** **توفير العرض** كما اتحسب لحظة تطبيقه — مستقل عن تعديل الخصم بعد كده. */
        val promoSaved: Double = 0.0,
        /** **كود الصنف** — بيتقرا من كارت الصنف وقت العرض (مش مخزّن على السطر). */
        val code: String? = null,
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
        val notes: String?,
        val lines: List<Line>,
        val linesTotal: Double,
        val partyBalance: Double?,
        val partyBalanceNote: String?,
        val kept: Boolean,
        val linesCount: Int,
        val linesSum: Double,
        val previousBalance: Double,
        val balanceAfter: Double,
        /** بلوك الحساب المحفوظ على المستند لو موجود (زي الويب) — للفحص والاختبار. */
        val balanceBlockJson: String?,
        /** دفعات الفاتورة بطرقها (نقدي · إنستاباي · …). فاضية على الفواتير القديمة. */
        val paidParts: List<PaidPart>,
        /** الفاتورة الأصلية للمرتجع. */
        val refInvoiceId: String?,
        /** الكاش اللي رجع مع المرتجع. */
        val refundCash: Double,
        /** تفاصيل الإضافات كما جاءت من الملف (أسماء ومبالغ) — بتتحفظ زي ما هي في التعديل. */
        val extraChargesRaw: String?,
        val overpaid: Double,
        /** **نسبة الضريبة المحفوظة على المستند** (٪) — صفر يعني مفيش ضريبة ولا سطر. */
        val taxRate: Double = 0.0,
        /** **مبلغ الضريبة المحفوظ على المستند** — مش محسوب من نسبة الشركة الحالية. */
        val taxAmount: Double = 0.0,
        /** **المندوب على المستند** والعمولة المتجمّدة عليه وقت الحفظ. */
        val repId: String? = null,
        val repName: String? = null,
        val commissionRate: Double = 0.0,
        val commissionFixed: Double = 0.0,
        val commission: Double = 0.0,
        /** النص المثبت أسفل الفاتورة، مستقل عن الملاحظة الداخلية وإعداد الافتراضي. */
        val footerNote: String? = null,
    ) {
        /** إجمالي الفاتورة قبل الضريبة — اللي سطر «اجمالي الفاتورة» بيعرضه. */
        val goodsTotal: Double get() = Money.round2(total - taxAmount)
    }

    fun invoiceDetail(id: String): InvoiceDetail? {
        val head = sql.query(
            """SELECT id, number, type, party_id, party_name, created_at, subtotal, discount,
                      extra_charges, total, paid, payment_recorded, refund_cash, party_effect,
                      effect_side, notes, kept, lines_count, lines_sum,
                      COALESCE(remaining,0), COALESCE(paid_shown,0), COALESCE(created_ms,0), COALESCE(overpaid,0),
                      COALESCE(previous,0), COALESCE(balance_after,0), balance_block, ref_invoice_id, paid_parts, extra_charges_raw,
                      COALESCE(tax_rate,0), COALESCE(tax_amount,0),
                      rep_id, rep_name, COALESCE(commission_rate,0), COALESCE(commission_fixed,0), COALESCE(commission_amount,0), footer_note
               FROM invoices WHERE id = ? LIMIT 1""",
            listOf(id),
        ).firstOrNull() ?: return null

        val type = head[2] as? String ?: ""
        val total = (head[9] as? Number)?.toDouble() ?: 0.0
        val paidStored = (head[10] as? Number)?.toDouble() ?: 0.0
        val recorded = (head[11] as? Number)?.toInt()?.let { it != 0 }
        val partyId = head[3] as? String

        val lines = sql.query(
            "SELECT invoice_items.product_name, invoice_items.unit, invoice_items.qty, invoice_items.price, invoice_items.total, invoice_items.product_id, COALESCE(invoice_items.unit_factor,1), COALESCE(invoice_items.unit_cost,0), " +
                "COALESCE(expiry_date,''), discount_kind, COALESCE(discount_value,0), COALESCE(discount_amount,0), promo_name, " +
                    "COALESCE(promo_saved,0), " +
                "NULLIF(COALESCE(p.code,''),'') " +
                "FROM invoice_items LEFT JOIN products p ON p.id = invoice_items.product_id " +
                "WHERE invoice_id = ? ORDER BY invoice_items.rowid",
            listOf(id),
        ).map {
            Line(
                productName = it[0] as? String ?: "",
                unit = it[1] as? String,
                qty = (it[2] as? Number)?.toDouble() ?: 0.0,
                price = (it[3] as? Number)?.toDouble() ?: 0.0,
                total = (it[4] as? Number)?.toDouble() ?: 0.0,
                productId = it[5] as? String,
                unitFactor = (it[6] as? Number)?.toDouble() ?: 1.0,
                unitCost = (it[7] as? Number)?.toDouble() ?: 0.0,
                expiry = (it[8] as? String)?.ifBlank { null },
                discountKind = it[9] as? String,
                discountValue = (it[10] as? Number)?.toDouble() ?: 0.0,
                discountAmount = (it[11] as? Number)?.toDouble() ?: 0.0,
                promoName = it[12] as? String,
                promoSaved = (it[13] as? Number)?.toDouble() ?: 0.0,
                // **الكود من عموده** (ob-111a): ob-95c حطّ `promo_saved` في العمود ١٣ قبل
                // `p.code`، فـ`it[13]` بقى رقم مش نص ⇒ الكود كان بيطلع `null` في كل فاتورة
                // والورق ما يطبعش كود الصنف خالص.
                code = it[14] as? String,
            )
        }

        val eff = invoiceEffect(type, total, paidStored, recorded, (head[12] as? Number)?.toDouble() ?: 0.0)
        val paidShown = (head[20] as? Number)?.toDouble() ?: paidOnInvoice(type, total, paidStored, recorded)
        val remainingStored = (head[19] as? Number)?.toDouble() ?: eff?.amount ?: 0.0
        val block = parseBalanceBlock(head[25] as? String)

        // الحساب السابق: كل اللي قبل الفاتورة دي بالتاريخ، من نفس طبقة الأرقام.
        var previous = 0.0
        var chainBalanceAfter = 0.0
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
                                      WHERE y.party_key = p.id AND y.id NOT LIKE 'refund-%'), 0)
                   FROM parties p WHERE p.id = ? LIMIT 1""",
                listOf(partyId),
            ).firstOrNull()
            // الحساب السابق والرصيد بعده محسوبين في سلسلة الحساب وقت الاستيراد.
            previous = (head[23] as? Number)?.toDouble() ?: 0.0
            val chainAfter = (head[24] as? Number)?.toDouble() ?: previous
            chainBalanceAfter = chainAfter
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
            paidShown = Money.round2(block?.paid ?: paidShown),
            remaining = Money.round2(block?.remaining ?: remainingStored),
            effectSide = eff?.side,
            effect = eff?.amount,
            notes = head[15] as? String,
            lines = lines,
            linesTotal = Money.round2(lines.sumOf { it.total }),
            partyBalance = partyBalance,
            partyBalanceNote = note,
            kept = ((head[16] as? Number)?.toInt() ?: 1) != 0,
            linesCount = (head[17] as? Number)?.toInt() ?: lines.size,
            linesSum = (head[18] as? Number)?.toDouble() ?: Money.round2(lines.sumOf { it.total }),
            previousBalance = block?.previous ?: previous,
            balanceAfter = Money.round2(block?.current ?: chainBalanceAfter),
            balanceBlockJson = head[25] as? String,
            paidParts = parsePaidParts(head[27] as? String),
            refInvoiceId = head[26] as? String,
            refundCash = Money.round2((head[12] as? Number)?.toDouble() ?: 0.0),
            extraChargesRaw = head[28] as? String,
            overpaid = (head[22] as? Number)?.toDouble() ?: 0.0,
            taxRate = Money.round2((head[29] as? Number)?.toDouble() ?: 0.0),
            taxAmount = Money.round2((head[30] as? Number)?.toDouble() ?: 0.0),
            repId = head[31] as? String,
            repName = head[32] as? String,
            commissionRate = (head[33] as? Number)?.toDouble() ?: 0.0,
            commissionFixed = (head[34] as? Number)?.toDouble() ?: 0.0,
            commission = (head[35] as? Number)?.toDouble() ?: 0.0,
            footerNote = head.getOrNull(36) as? String,
        )
    }

    // ---------------------------------------------------------------- الأطراف والحسابات

    // ---------------------------------------------------------------- المناديب والعمولات

    /** مندوب وعمولته: نسبة من قيمة المستند، أو مبلغ ثابت لكل مستند، أو الاتنين. */
    data class Rep(
        val id: String,
        val name: String,
        val phone: String,
        val rate: Double,
        val fixed: Double,
    )

    fun reps(): List<Rep> = sql.query(
        "SELECT id, COALESCE(name,''), COALESCE(phone,''), COALESCE(commission_rate,0), COALESCE(commission_fixed,0) " +
            "FROM reps ORDER BY COALESCE(created_ms,0) DESC, name",
        emptyList<String>(),
    ).map { Rep(it[0] as String, it[1] as? String ?: "", it[2] as? String ?: "", (it[3] as? Number)?.toDouble() ?: 0.0, (it[4] as? Number)?.toDouble() ?: 0.0) }

    fun rep(id: String): Rep? = reps().firstOrNull { it.id == id }

    /** إضافة أو تعديل مندوب — الصف بيتحفظ في ملف النسخة الاحتياطية كمان (جدول `reps`). */
    fun saveRep(name: String, phone: String, rate: Double, fixed: Double, id: String = java.util.UUID.randomUUID().toString()): String {
        val clean = name.trim()
        if (clean.isEmpty()) return id
        sql.transaction {
            val obj = repJson(id, clean, phone.trim(), rate, fixed)
            val seq = chunkOf("reps", id)
            if (seq != null) rewriteRows("reps", { it.optString("id") == id }, listOf(obj), setOf(seq))
            else appendRow("reps", obj)
            projectRep(obj, id)
        }
        return id
    }

    fun deleteRep(id: String): String? {
        val used = (sql.query("SELECT COUNT(*) FROM invoices WHERE rep_id = ?", listOf(id))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        // **المندوب اللي عليه مستندات ما بيتشالش**: العمولة متجمّدة على المستند، وحذفه بيسيب
        // تقرير بلا اسم. بيتقفل بدل ما يتشال.
        if (used > 0) return "المندوب ده عليه $used مستند — ما ينفعش يتشال. غيّر نسبته لو مش شغال."
        sql.transaction {
            val seq = chunkOf("reps", id)
            if (seq != null) rewriteRows("reps", { it.optString("id") == id }, emptyList(), setOf(seq))
            sql.exec("DELETE FROM reps WHERE id = ?", listOf(id))
        }
        return null
    }

    private fun repJson(id: String, name: String, phone: String, rate: Double, fixed: Double): JSONObject =
        JSONObject().apply {
            put("id", id)
            put("name", name)
            put("phone", if (phone.isBlank()) JSONObject.NULL else phone)
            put("commission_rate", Money.round2(if (rate > 0) rate else 0.0))
            put("commission_fixed", Money.round2(if (fixed > 0) fixed else 0.0))
            put("created_ms", System.currentTimeMillis())
            put("source", "native")
        }

    private fun projectRep(row: JSONObject, id: String?) {
        if (id == null) return
        sql.exec(
            "INSERT OR REPLACE INTO reps(id, name, phone, commission_rate, commission_fixed, created_ms) VALUES(?,?,?,?,?,?)",
            listOf(id, str(row, "name"), str(row, "phone"), num(row, "commission_rate"), num(row, "commission_fixed"), num(row, "created_ms").toLong()),
        )
    }

    /** سطر تقرير مندوب في فترة: عدد مستنداته ومبيعاته الصافية وعمولته المتجمّدة. */
    data class RepReportRow(
        val repId: String,
        val repName: String,
        val invoices: Int,
        val returns: Int,
        val sales: Double,
        val commission: Double,
    )

    /**
     * **عمولات المناديب لفترة** (يوم القاهرة): كل رقم من المستندات نفسها — المبيعات صافي
     * (بيع - مرتجع) والعمولة مجموع المتجمّد على كل مستند. المستند المكرر مش بيتحسب.
     */
    fun repCommissions(fromDay: String, toDay: String): List<RepReportRow> =
        sql.query(
            """SELECT COALESCE(rep_id,''), COALESCE(MAX(rep_name),''),
                      SUM(CASE WHEN type IN ('cash_sale','credit_sale') THEN 1 ELSE 0 END),
                      SUM(CASE WHEN type = 'sale_return' THEN 1 ELSE 0 END),
                      COALESCE(SUM(CASE WHEN type IN ('cash_sale','credit_sale') THEN ABS(total)
                                        WHEN type = 'sale_return' THEN -ABS(total) ELSE 0 END), 0),
                      COALESCE(SUM(COALESCE(commission_amount,0)), 0)
               FROM invoices
               WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
                 AND """ + companyClause() + """
                 AND rep_id IS NOT NULL AND rep_id <> ''
               GROUP BY COALESCE(rep_id,'')
               ORDER BY 6 DESC""",
            listOf(fromDay, toDay),
        ).map {
            RepReportRow(
                repId = it[0] as? String ?: "",
                repName = it[1] as? String ?: "",
                invoices = (it[2] as? Number)?.toInt() ?: 0,
                returns = (it[3] as? Number)?.toInt() ?: 0,
                sales = Money.round2((it[4] as? Number)?.toDouble() ?: 0.0),
                commission = Money.round2((it[5] as? Number)?.toDouble() ?: 0.0),
            )
        }

    data class PartyRow(
        val id: String,
        val name: String,
        val phone: String?,
        val kind: String,
        val balance: Double,
        /** الرصيد الافتتاحي — شاشة التعديل بتحتاجه. */
        val opening: Double = 0.0,
    )

    /** Find another party with the same normalized phone, across customers and suppliers. */
    fun otherPartyNameWithPhone(phone: String?, exceptId: String? = null): String? {
        val normalized = PhoneNumbers.normalize(phone)
        val forms = PhoneNumbers.legacyForms(normalized)
        if (forms.isEmpty()) return null
        val marks = forms.joinToString(",") { "?" }
        // Also compare after removing common legacy formatting. This remains a read-only lookup.
        val compact = "REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(COALESCE(phone,''),' ',''),char(9),''),'-',''),'(',''),')',''),'+','')"
        val rows = sql.query(
            "SELECT id, name, phone FROM parties WHERE phone IN ($marks) OR $compact IN ($marks)",
            forms + forms,
        )
        return rows.firstOrNull { row ->
            val id = row.getOrNull(0) as? String
            id != exceptId && PhoneNumbers.normalize(row.getOrNull(2) as? String) == normalized
        }?.getOrNull(1) as? String
    }

    /** **المستحق على العملاء**: إجمالي أرصدتهم الموجبة + عدّ اللي عليهم / مصفّرين / ليهم. */
    data class Receivables(val owed: Double, val debtors: Int, val settled: Int, val creditors: Int)

    fun receivables(): Receivables {
        val r = sql.query(
            """SELECT COALESCE(SUM(CASE WHEN balance > 0.004 THEN balance ELSE 0 END), 0),
                      COALESCE(SUM(CASE WHEN balance > 0.004 THEN 1 ELSE 0 END), 0),
                      COALESCE(SUM(CASE WHEN ABS(balance) <= 0.004 THEN 1 ELSE 0 END), 0),
                      COALESCE(SUM(CASE WHEN balance < -0.004 THEN 1 ELSE 0 END), 0)
               FROM parties WHERE kind = 'customer' AND """ + companyClause(),
            emptyList<String>(),
        ).firstOrNull()
        return Receivables(
            owed = Money.round2((r?.get(0) as? Number)?.toDouble() ?: 0.0),
            debtors = (r?.get(1) as? Number)?.toInt() ?: 0,
            settled = (r?.get(2) as? Number)?.toInt() ?: 0,
            creditors = (r?.get(3) as? Number)?.toInt() ?: 0,
        )
    }

    /**
     * **كروت الرئيسية الأربعة** — رقم واحد لكل كارت، ومن نفس مصدر شاشة الحسابات والتقارير.
     *
     * القاعدة (المستند «كل رقم من مصدر واحد على الجهاز»): الكارت ما بيحسبش بنفسه. البيع من نفس
     * تعريف التقارير (بيع ناقص مرتجع)، والأرصدة من نفس `SUM(balance)` اللي شاشة الحسابات بتعرضه
     * (`partyTotals`). أي اختلاف بين الكارت والشاشة يبقى عيب، مش تفسير.
     *
     * - `supplierDue`: اللي علينا للموردين — الرصيد الموجب للمورد معناه إن إحنا اللي مديونين له.
     * - `customerDue`: اللي لينا على العملاء — **بعد خصم الأرصدة الدائنة**، يعني صافي مجموع
     *   الأرصدة زي شاشة الحسابات بالحرف.
     * - `customerCredits`: مقدار الأرصدة الدائنة اللي اتخصمت (موجب)، بيتعرض تحتها في سطر صغير.
     */
    data class HomeCards(
        val todaySales: Double,
        val monthSales: Double,
        val supplierDue: Double,
        val customerDue: Double,
        val customerCredits: Double,
    )

    /**
     * **مبيعات فترة** = فواتير البيع (نقدي + آجل) ناقص المرتجعات — نفس تعريف تقرير المبيعات
     * بالحرف (`Reports.byRep` و`Reports.profit`)، بنفس اليوم القاهري ونفس `kept`.
     */
    fun salesIn(from: String, to: String): Double {
        val r = sql.query(
            """SELECT COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN i.total
                                      WHEN i.type = 'sale_return' THEN -i.total ELSE 0 END), 0)
               FROM invoices i
               WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                 AND i.type IN ('cash_sale','credit_sale','sale_return')
                 AND """ + companyClause("i"),
            listOf(from, to),
        ).firstOrNull()
        return Money.round2((r?.get(0) as? Number)?.toDouble() ?: 0.0)
    }

    /** كروت الرئيسية الأربعة، ومعاها مقدار الأرصدة الدائنة اللي اتخصمت من كارت العملاء. */
    fun homeCards(today: String, monthFrom: String, monthTo: String): HomeCards {
        val r = sql.query(
            """SELECT
                 COALESCE(SUM(CASE WHEN kind = 'supplier' THEN balance ELSE 0 END), 0),
                 COALESCE(SUM(CASE WHEN kind = 'customer' THEN balance ELSE 0 END), 0),
                 COALESCE(SUM(CASE WHEN kind = 'customer' AND balance < -0.004 THEN -balance ELSE 0 END), 0)
               FROM parties WHERE """ + companyClause(),
            emptyList<String>(),
        ).firstOrNull()
        return HomeCards(
            todaySales = salesIn(today, today),
            monthSales = salesIn(monthFrom, monthTo),
            supplierDue = Money.round2((r?.get(0) as? Number)?.toDouble() ?: 0.0),
            customerDue = Money.round2((r?.get(1) as? Number)?.toDouble() ?: 0.0),
            customerCredits = Money.round2((r?.get(2) as? Number)?.toDouble() ?: 0.0),
        )
    }

    // ===================== بحث الأطراف =====================

    /**
     * **تطبيع عربي للبحث**: الألف بكل صورها، الياء، التاء المربوطة، الواو المهموزة، التشكيل
     * والتطويل، والمسافات. عشان «اسلام» يلاقي «إسلام» و«إســلام» و«إِسْلَام».
     */
    fun normalizeSearch(text: String): String {
        val out = StringBuilder(text.length)
        for (ch in text) {
            when (ch) {
                'أ', 'إ', 'آ', 'ٱ' -> out.append('ا')
                'ى', 'ئ' -> out.append('ي')
                'ؤ' -> out.append('و')
                'ة' -> out.append('ه')
                in '\u064B'..'\u065F', '\u0670', '\u0640' -> Unit
                else -> out.append(ch.lowercaseChar())
            }
        }
        return out.toString().trim().replace(Regex("\\s+"), " ")
    }

    /** نوع فهرس البحث المتاح على القاعدة دي: `trigram` (بحث بأي جزء) · `unicode` (أول الكلمة) · `none`. */
    private fun partyIndexKind(): String = meta("party_index_kind") ?: "none"

    /**
     * **بناء فهرس بحث الأطراف** لو مش مبني أو البيانات اتغيّرت من تحته (استيراد/استعادة).
     * FTS5 لو متاح: `trigram` بيدوّر بأي جزء من الكلمة، و`unicode61` بيدوّر بأول الكلمة.
     * ولو SQLite من غير FTS5، بيفضل البحث بـLIKE زي الأول — نفس النتيجة، أبطأ.
     */
    fun ensurePartyIndex() {
        if (meta("party_index") == PARTY_INDEX_VERSION) return
        if (meta("party_index_kind") == null) {
            var kind = "none"
            try {
                sql.exec("CREATE VIRTUAL TABLE IF NOT EXISTS party_fts USING fts5(norm, party_id UNINDEXED, tokenize='trigram')")
                kind = "trigram"
            } catch (e: Throwable) {
                try {
                    sql.exec("CREATE VIRTUAL TABLE IF NOT EXISTS party_fts USING fts5(norm, party_id UNINDEXED, tokenize='unicode61 remove_diacritics 1')")
                    kind = "unicode"
                } catch (e2: Throwable) {
                    kind = "none"
                }
            }
            putMeta("party_index_kind", kind)
        }
        if (partyIndexKind() == "none") {
            putMeta("party_index", PARTY_INDEX_VERSION)
            return
        }
        // **معاملة واحدة**: مليون طرف في معاملة واحدة، مش مليون كتابة على القرص.
        sql.transaction {
            sql.exec("DELETE FROM party_fts")
            for (r in sql.query("SELECT rowid, id, COALESCE(name,'') FROM parties")) {
                val rid = (r[0] as? Number)?.toLong() ?: continue
                sql.exec(
                    "INSERT INTO party_fts(rowid, norm, party_id) VALUES(?,?,?)",
                    listOf(rid, normalizeSearch(r[2] as? String ?: ""), r[1]),
                )
            }
            putMeta("party_index", PARTY_INDEX_VERSION)
        }
    }

    /** طرف جديد أو معدّل دخل الفهرس (بعد ما اسمه اتكتب في القاعدة). */
    private fun indexParty(id: String) {
        if (partyIndexKind() == "none") return
        val r = sql.query("SELECT rowid, COALESCE(name,'') FROM parties WHERE id = ? LIMIT 1", listOf(id)).firstOrNull() ?: return
        val rid = (r[0] as? Number)?.toLong() ?: return
        // **OR REPLACE**: بناء الفهرس بيفهرس كل الأطراف — بما فيهم اللي لسه اتكتب في نفس
        // المعاملة — فالطرف ممكن يوصل هنا وهو مفهرس خلاص. الاستبدال بيمنع تصادم الـrowid.
        sql.exec(
            "INSERT OR REPLACE INTO party_fts(rowid, norm, party_id) VALUES(?,?,?)",
            listOf(rid, normalizeSearch(r[1] as? String ?: ""), id),
        )
    }

    /** طرف اتشال أو اتغيّر اسمه: يتشال من الفهرس بالاسم القديم (FTS5 بيمسح بالصف). */
    private fun unindexParty(id: String) {
        if (partyIndexKind() == "none") return
        val r = sql.query("SELECT rowid, COALESCE(name,'') FROM parties WHERE id = ? LIMIT 1", listOf(id)).firstOrNull() ?: return
        val rid = (r[0] as? Number)?.toLong() ?: return
        // **بالصف**: الفهرس بيتمسح بالـrowid بتاعه، مش بالبحث جوه النص.
        sql.exec("DELETE FROM party_fts WHERE rowid = ?", listOf(rid))
    }

    /** استعلام الفهرس للبحث — أو null لو مفيش فهرس ونرجع لـLIKE. */
    // ---------------------------------------------------------------- فهرس بحث الأصناف

    private fun itemIndexKind(): String = meta("item_index_kind") ?: "none"

    /**
     * **فهرس بحث الأصناف** (١ يناير ٢٠٢٧): الاسم والكود والباركود والكود البديل في فهرس واحد.
     * قبل كده البحث كان `LIKE '%q%'` على مليون صنف — بيمسح الجدول كله.
     * FTS5 trigram لو متاح (بيلاقي أي جزء من الكلمة)، وإلا LIKE زي الأول — نفس النتيجة أبطأ.
     */
    /**
     * **الفهرس محتاج بناء؟** (ob-108): الشاشة بتقول «بجهّز البحث…» وهي بتتبني، والبناء بيحصل
     * في الخلفية بعد الاستيراد/الاستعادة مش عند أول حرف يكتبه المستخدم.
     */
    fun itemIndexPending(): Boolean = meta("item_index") != ITEM_INDEX_VERSION

    /** **الفهرس بقى قديم** (بعد استيراد/استعادة): يتعلّم إنه محتاج بناء، والبناء في الخلفية. */
    fun invalidateItemIndex() {
        try { putMeta("item_index", "") } catch (ignored: Throwable) {}
    }

    private val itemIndexLock = Any()

    fun ensureItemIndex() {
        if (meta("item_index") == ITEM_INDEX_VERSION) return
        // **بناء واحد بس** (ob-111c): البحث ممكن يسبق الـwarmer، والاتنين كانوا بيبنوا الفهرس
        // مرتين (٢٫٦ ثانية على ٢٠٠ ألف صنف، مرتين على التليفون = ANR). القفل بيمنع التزاحم،
        // وإعادة القراءة جوه المعاملة بتمنع البناء التاني لو حد خلّص قبلنا.
        synchronized(itemIndexLock) {
            buildItemIndexLocked()
        }
    }

    private fun buildItemIndexLocked() {
        if (meta("item_index") == ITEM_INDEX_VERSION) return
        if (meta("item_index_kind") == null) {
            var kind = "none"
            try {
                sql.exec("CREATE VIRTUAL TABLE IF NOT EXISTS item_fts USING fts5(norm, item_id UNINDEXED, tokenize='trigram')")
                kind = "trigram"
            } catch (e: Throwable) {
                try {
                    sql.exec("CREATE VIRTUAL TABLE IF NOT EXISTS item_fts USING fts5(norm, item_id UNINDEXED, tokenize='unicode61 remove_diacritics 1')")
                    kind = "unicode"
                } catch (e2: Throwable) {
                    kind = "none"
                }
            }
            putMeta("item_index_kind", kind)
        }
        if (itemIndexKind() == "none") {
            putMeta("item_index", ITEM_INDEX_VERSION)
            return
        }
        sql.transaction {
            // **جوه المعاملة برضه**: خيط تاني ممكن يكون خلّص البناء قبل ما نبدأ.
            if (meta("item_index") == ITEM_INDEX_VERSION) return@transaction
            sql.exec("DELETE FROM item_fts")
            for (r in sql.query(
                "SELECT rowid, id, COALESCE(name,''), COALESCE(code,''), COALESCE(barcode,''), COALESCE(alt_code,'') FROM products",
            )) {
                val rid = (r[0] as? Number)?.toLong() ?: continue
                sql.exec(
                    "INSERT INTO item_fts(rowid, norm, item_id) VALUES(?,?,?)",
                    listOf(rid, normalizeSearch(itemIndexText(r[2] as? String, r[3] as? String, r[4] as? String, r[5] as? String)), r[1]),
                )
            }
            putMeta("item_index", ITEM_INDEX_VERSION)
        }
    }

    private fun itemIndexText(name: String?, code: String?, barcode: String?, alt: String?): String =
        listOfNotNull(name, code, barcode, alt).joinToString(" ")

    /** صنف جديد أو معدّل دخل الفهرس. */
    private fun indexItem(id: String) {
        if (itemIndexKind() == "none") return
        val r = sql.query(
            "SELECT rowid, COALESCE(name,''), COALESCE(code,''), COALESCE(barcode,''), COALESCE(alt_code,'') FROM products WHERE id = ? LIMIT 1",
            listOf(id),
        ).firstOrNull() ?: return
        val rid = (r[0] as? Number)?.toLong() ?: return
        sql.exec(
            "INSERT OR REPLACE INTO item_fts(rowid, norm, item_id) VALUES(?,?,?)",
            listOf(rid, normalizeSearch(itemIndexText(r[1] as? String, r[2] as? String, r[3] as? String, r[4] as? String)), id),
        )
    }

    /** صنف اتشال: يتشال من الفهرس. */
    private fun unindexItem(rowid: Long) {
        if (itemIndexKind() == "none") return
        try { sql.exec("DELETE FROM item_fts WHERE rowid = ?", listOf(rowid)) } catch (ignored: Throwable) {}
    }

    /** تعبير مطابقة الفهرس للنص المكتوب — `null` يعني استخدم LIKE. */
    private fun itemMatch(q: String): String? {
        // **الشبكة ما تفشلش بصمت** (ob-111c): لو بناء الفهرس وقع، البحث بيرجع لـLIKE بدل ما
        // يرجّع قايمة فاضية والمنتقي يقول «مفيش صنف» على كتالوج كامل.
        try {
            ensureItemIndex()
        } catch (e: Throwable) {
            // الـcore مالهوش `android.util.Log` — الفشل بيوصل من الـwarmer في الشاشة، وهنا
            // بنرجّع `null` يعني LIKE: نتيجة صح وبطيئة بدل نتيجة فاضية.
            return null
        }
        val norm = normalizeSearch(q)
        if (norm.isEmpty()) return null
        val quote = "\""
        return when (itemIndexKind()) {
            "trigram" -> if (norm.length < 3) null else quote + norm.replace(quote, quote + quote) + quote
            "unicode" -> norm.split(' ').filter { it.isNotBlank() }
                .joinToString(" ") { tok -> quote + tok.replace(quote, quote + quote) + quote + "*" }
            else -> null
        }
    }

    private fun partyMatch(q: String): String? {
        ensurePartyIndex()
        val quote = "\""
        val norm = normalizeSearch(q)
        if (norm.isEmpty()) return null
        return when (partyIndexKind()) {
            // **trigram**: أي جزء من الكلمة. أقل من ٣ حروف مالوش trigram إلى LIKE.
            "trigram" -> if (norm.length < 3) null else quote + norm.replace(quote, quote + quote) + quote
            // **unicode61**: كل كلمة بأولها (البادئة).
            "unicode" -> norm.split(' ')
                .filter { it.isNotBlank() }
                .joinToString(" ") { tok -> quote + tok.replace(quote, quote + quote) + quote + "*" }
            else -> null
        }
    }

    /** **طرف واحد بمعرّفه** — مش تحميل ١٠٠ ألف طرف عشان نلاقي واحد. */
    fun partyById(id: String): PartyRow? = sql.query(
        "SELECT id, name, phone, kind, balance, COALESCE(opening_balance,0) FROM parties WHERE id = ? LIMIT 1",
        listOf(id),
    ).firstOrNull()?.let {
        PartyRow(
            id = it[0] as String,
            name = it[1] as? String ?: "",
            phone = it[2] as? String,
            kind = it[3] as? String ?: "customer",
            balance = Money.round2((it[4] as? Number)?.toDouble() ?: 0.0),
            opening = Money.round2((it[5] as? Number)?.toDouble() ?: 0.0),
        )
    }

    /** **عدّاد الأطراف** — بنفس فلتر القايمة (الشركة)، وإلا العنوان بيعدّ الشركتين والصفوف واحدة. */
    fun countParties(kind: String): Int =
        (sql.query("SELECT COUNT(*) FROM parties WHERE kind = ? AND " + companyClause(), listOf(kind))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0

    /**
     * **فلتر قايمة الأطراف**: بحث + نوع + ترتيب — كله في SQL على كل النتائج.
     * الترتيب: `balance_desc` (الأكبر مديونية، الافتراضي) · `balance_asc` · `name_asc` · `name_desc`.
     */
    data class PartyFilter(
        val kind: String = "customer",
        val query: String? = null,
        /** **الافتراضي «الأحدث»** (قرار مينا ١ يناير ٢٠٢٧). */
        val sort: String = "newest",
        /** `debtor` عليه فلوس · `creditor` ليه فلوس · `settled` مصفّى. */
        val balance: String? = null,
        /**
         * **إخفاء اللي رصيده صفر** (قرار مينا، ١ يناير ٢٠٢٧: «الافتراضي مخفي»). الشرط في
         * `partyWhere` عشان الصفحات والعدّاد والإجمالي كلهم يمشوا على نفس الفلتر.
         */
        val hideZero: Boolean = false,
    )

    /**
     * **أشكال رقم التليفون** اللي بتتكتب في البحث: الرقم المخزّن مطبَّع (`+201012345678`)،
     * فاللي بيكتب `01012345678` لازم يلاقيه. بنولّد الأشكال المتوقعة بدل ما نطبّع العمود.
     */
    private fun phonePatterns(q: String): List<String> {
        val digits = q.filter { it.isDigit() }
        if (digits.isEmpty()) return emptyList()
        val out = LinkedHashSet<String>()
        out.add("%$digits%")
        if (digits.startsWith("0") && digits.length >= 9) {
            out.add("%20${digits.drop(1)}%")
            out.add("%${digits.drop(1)}%")
        }
        if (digits.startsWith("20") && digits.length >= 11) out.add("%0${digits.drop(2)}%")
        return out.toList()
    }

    private fun partyWhere(f: PartyFilter): Pair<String, MutableList<Any?>> {
        val where = ArrayList<String>()
        val args = ArrayList<Any?>()
        where.add(companyClause())
        where.add("kind = ?")
        args.add(f.kind)
        when (f.balance) {
            "debtor" -> where.add("COALESCE(balance,0) > 0.004")
            "creditor" -> where.add("COALESCE(balance,0) < -0.004")
            "settled" -> where.add("ABS(COALESCE(balance,0)) <= 0.004")
        }
        val q = f.query?.trim().orEmpty()
        // **«بدون رصيد صفر» للقايمة بس، مش للبحث** (٢ يناير ٢٠٢٧): طرف جديد رصيده صفر كان
        // بيختفي حتى وهو مكتوب بالاسم في البحث، فالمستخدم يحفظ ويفتكر إن الحفظ ضاع.
        // لما فيه بحث بنسيب شرط الصفر — البحث بيلاقيه.
        if (f.hideZero && q.isEmpty()) where.add("ABS(COALESCE(balance,0)) > 0.004")
        if (q.isNotEmpty()) {
            // **نفس مسار منتقي الطرف**: الأرقام بتتقارن بأشكالها (المخزّن `+20…` والمكتوب
            // `010…`)، والاسم بيدور في فهرس البحث المطبَّع — «احمد» بيلاقي «أحمد».
            val byPhone = q.any { it.isDigit() }
            val match = if (byPhone) null else partyMatch(q)
            if (match != null) {
                where.add("id IN (SELECT party_id FROM party_fts WHERE party_fts MATCH ?)")
                args.add(match)
            } else {
                val pats = phonePatterns(q)
                val ors = ArrayList<String>()
                ors.add("name LIKE ?"); args.add("%$q%")
                for (p in pats) { ors.add("phone LIKE ?"); args.add(p) }
                where.add("(" + ors.joinToString(" OR ") + ")")
            }
        }
        return where.joinToString(" AND ") to args
    }

    private fun partyOrder(sort: String): String = when (sort) {
        // **الأحدث**: اللي اتضاف آخر واحد فوق، والقديم اللي ملوش تاريخ آخر القايمة.
        "newest" -> "COALESCE(created_ms,0) DESC, name ASC"
        "balance_asc" -> "COALESCE(balance,0) ASC, name ASC"
        "name_asc" -> "name ASC"
        "name_desc" -> "name DESC"
        else -> "ABS(COALESCE(balance,0)) DESC, name ASC"
    }

    fun countPartiesFiltered(f: PartyFilter): Int {
        val (where, args) = partyWhere(f)
        return (sql.query("SELECT COUNT(*) FROM parties WHERE $where", args).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }

    fun pagePartiesFiltered(offset: Int, limit: Int, f: PartyFilter): List<PartyRow> {
        val (where, args) = partyWhere(f)
        args.add(limit); args.add(offset)
        return sql.query(
            "SELECT id, name, phone, kind, balance, COALESCE(opening_balance,0) FROM parties WHERE $where " +
                "ORDER BY " + partyOrder(f.sort) + " LIMIT ? OFFSET ?",
            args,
        ).map {
            PartyRow(
                id = it[0] as String,
                name = it[1] as? String ?: "",
                phone = it[2] as? String,
                kind = it[3] as? String ?: "customer",
                balance = Money.round2((it[4] as? Number)?.toDouble() ?: 0.0),
                opening = Money.round2((it[5] as? Number)?.toDouble() ?: 0.0),
            )
        }
    }

    /** قايمة العملاء أو الموردين بالرصيد، الأكبر مديونية فوق. */
    fun partiesPage(offset: Int, limit: Int, kind: String, query: String? = null): List<PartyRow> {
        val q = query?.trim().orEmpty()
        val rows = if (q.isEmpty()) {
            sql.query(
                "SELECT id, name, phone, kind, balance, COALESCE(opening_balance,0) FROM parties WHERE kind = ? " +
                    "AND " + companyClause() + " ORDER BY ABS(COALESCE(balance,0)) DESC, name LIMIT ? OFFSET ?",
                listOf(kind, limit, offset),
            )
        } else {
            // **بالفهرس**: البحث برقم تليفون أو بأرقام ليه مساره (LIKE)، والاسم بيدور في فهرس
            // البحث — مليون طرف في أقل من ٣٠٠ مللي بدل مسح ٢ مليون صف.
            val byPhone = q.any { it.isDigit() }
            val match = if (byPhone) null else partyMatch(q)
            if (match != null) {
                sql.query(
                    "SELECT id, name, phone, kind, balance, COALESCE(opening_balance,0) FROM parties WHERE kind = ? " +
                        "AND id IN (SELECT party_id FROM party_fts WHERE party_fts MATCH ?) " +
                        "ORDER BY ABS(COALESCE(balance,0)) DESC, name LIMIT ? OFFSET ?",
                    listOf(kind, match, limit, offset),
                )
            } else {
                val pats = phonePatterns(q)
                val ors = ArrayList<String>().apply {
                    add("name LIKE ?")
                    for (p in pats) add("phone LIKE ?")
                }
                val a = ArrayList<Any?>().apply {
                    add(kind); add("%$q%")
                    for (p in pats) add(p)
                    add(limit); add(offset)
                }
                sql.query(
                    "SELECT id, name, phone, kind, balance, COALESCE(opening_balance,0) FROM parties WHERE kind = ? AND (" +
                        ors.joinToString(" OR ") + ") " +
                        "ORDER BY ABS(COALESCE(balance,0)) DESC, name LIMIT ? OFFSET ?",
                    a,
                )
            }
        }
        return rows.map {
            PartyRow(
                id = it[0] as String,
                name = it[1] as? String ?: "",
                phone = it[2] as? String,
                kind = it[3] as? String ?: "customer",
                balance = Money.round2((it[4] as? Number)?.toDouble() ?: 0.0),
                opening = Money.round2((it[5] as? Number)?.toDouble() ?: 0.0),
            )
        }
    }

    data class StatementRow(
        val date: String,
        val label: String,
        val number: String,
        val amount: Double,
        val effect: Double,
        val running: Double,
        val isVoucher: Boolean,
        val invoiceId: String?,
        /** معرّف السند — بيفتح السند من الكشف عشان يتعدّل أو يتشال. */
        val voucherId: String? = null,
    )

    data class Statement(
        val id: String,
        val name: String,
        val phone: String?,
        val kind: String,
        val opening: Double,
        val rows: List<StatementRow>,
        val closing: Double,
        val invoiceCount: Int,
        val voucherCount: Int,
        /** مجموع المدين (الحركات الموجبة) والدائن (السالب) **للفترة المعروضة بس**. */
        val debit: Double = 0.0,
        val credit: Double = 0.0,
        /** **ضريبة القيمة المضافة على مستندات الكشف** — سطر لوحده في الكشف المطبوع والشاشة. */
        val taxTotal: Double = 0.0,
    ) {
        val net: Double get() = Money.round2(debit - credit)
    }

    /**
     * كشف الحساب: الافتتاحي، وبعده كل مستند وسند بالترتيب الزمني، والرصيد بعد كل حركة.
     * الأرقام كلها من الأعمدة المحسوبة — مفيش جمع بنود هنا.
     */
    fun partyStatement(id: String, from: String? = null, to: String? = null): Statement? {
        val head = sql.query(
            "SELECT id, name, phone, kind, COALESCE(opening_balance,0), COALESCE(balance,0) FROM parties WHERE id = ? LIMIT 1",
            listOf(id),
        ).firstOrNull() ?: return null

        val raw = ArrayList<Triple<String, String, StatementRow>>() // (date, tiebreak, row)
        val invoices = sql.query(
            """SELECT created_at, type, number, total, COALESCE(party_effect,0), id,
                      COALESCE(refund_cash,0), COALESCE(tax_amount,0), COALESCE(cairo_day,'')
               FROM invoices WHERE party_key = ? AND COALESCE(kept,1) = 1""",
            listOf(id),
        )
        var taxTotal = 0.0
        for (r in invoices) {
            // **الترتيب على يوم القاهرة بصيغة ISO** (`yyyy-MM-dd`)، والعرض بصيغة الورق.
            // الترتيب على `dd-MM-yyyy` كان بيرتّب باليوم في الشهر — كشوف ١٩٧ طرف طلعت مقلوبة.
            // **العمود المخزّن أول** (ob-109): الحساب لكل صف كان بياخد ٩٦٪ من الزمن.
            val iso = (r[8] as? String)?.takeIf { it.length == 10 } ?: cairoDay(r[0] as? String)
            val type = r[1] as? String ?: ""
            val number = r[2] as? String ?: ""
            val total = (r[3] as? Number)?.toDouble() ?: 0.0
            val effect = (r[4] as? Number)?.toDouble() ?: 0.0
            val cash = (r[6] as? Number)?.toDouble() ?: 0.0
            val isReturn = type == "sale_return" || type == "purchase_return"
            // **الضريبة على مستندات الكشف** (٢ يناير ٢٠٢٧ — عيب ٤٦ و٤٧): الضريبة المحفوظة على كل
            // مستند (مش محسوبة بنسبة النهاردة)، **وبس اللي جوه الفترة** — قبل كده كانت بتتجمع من
            // كل مستندات الطرف، فكشف شهر بيوري ضريبة العمر كله جنب «إجمالي مدين (الفترة)».
            // **ومرتجع البيع/الشراء بيقلّل الضريبة** زي ما `totals()` بيعمل (`tax = بيع − مرتجع`)،
            // مش بيزوّدها.
            val insidePeriod = (from == null || iso >= from) && (to == null || iso <= to)
            if (insidePeriod) {
                val t = (r[7] as? Number)?.toDouble() ?: 0.0
                taxTotal += if (isReturn) -t else t
            }
            // **مرتجع بكاش: سطرين زي الويب بالحرف** — المستند بقيمته، و«ردّ كاش مرتجع» بالكاش.
            // مجموعهما نفس أثر المستند، فمافيش رقم بيتغيّر؛ بس صاحب المحل بيشوف بعينه إنه رجّع كاش.
            if (isReturn && cash > 0) {
                raw.add(
                    Triple(iso, "1", StatementRow(
                        date = dateTextFromDay(iso),
                        label = docLabel(type),
                        number = number,
                        amount = total,
                        effect = Money.round2(effect - cash),
                        running = 0.0,
                        isVoucher = false,
                        invoiceId = r[5] as? String,
                    ))
                )
                raw.add(
                    Triple(iso, "1", StatementRow(
                        date = dateTextFromDay(iso),
                        label = "ردّ كاش مرتجع",
                        number = number,
                        amount = cash,
                        effect = cash,
                        running = 0.0,
                        isVoucher = false,
                        invoiceId = r[5] as? String,
                    ))
                )
            } else {
                raw.add(
                    Triple(iso, "1", StatementRow(
                        date = dateTextFromDay(iso),
                        label = docLabel(type),
                        number = number,
                        amount = total,
                        effect = effect,
                        running = 0.0,
                        isVoucher = false,
                        invoiceId = r[5] as? String,
                    ))
                )
            }
        }
        val vouchers = sql.query(
            """SELECT created_at, number, amount, COALESCE(voucher_delta,0), id, COALESCE(cairo_day,'')
               FROM payments WHERE party_key = ? AND id NOT LIKE 'refund-%'""",
            listOf(id),
        )
        for (r in vouchers) {
            val isoV = (r[5] as? String)?.takeIf { it.length == 10 } ?: cairoDay(r[0] as? String)
            raw.add(
                Triple(isoV, "2", StatementRow(
                    date = dateTextFromDay(isoV),
                    label = "سند",
                    number = r[1] as? String ?: "",
                    amount = (r[2] as? Number)?.toDouble() ?: 0.0,
                    effect = (r[3] as? Number)?.toDouble() ?: 0.0,
                    running = 0.0,
                    isVoucher = true,
                    invoiceId = null,
                    voucherId = r[4] as? String,
                ))
            )
        }
        raw.sortWith(compareBy({ it.first }, { it.second }))
        // **فترة من/إلى**: الرصيد الافتتاحي = افتتاحي الطرف + أثر كل حركة **قبل** «من».
        // من غيره الكشف يطلع رقم غلط في آخره — ده أهم جزء في الفترة.
        val partyOpening = (head[4] as? Number)?.toDouble() ?: 0.0
        val beforeFrom = if (from == null) emptyList() else raw.filter { it.first < from }
        val running0 = Money.round2(partyOpening + beforeFrom.sumOf { it.third.effect })
        var running = running0
        val inPeriod = raw.filter { (from == null || it.first >= from) && (to == null || it.first <= to) }
        val rows = inPeriod.map { (_, _, row) ->
            running = Money.round2(running + row.effect)
            row.copy(running = running)
        }
        val debit = Money.round2(inPeriod.sumOf { if (it.third.effect > 0) it.third.effect else 0.0 })
        val credit = Money.round2(inPeriod.sumOf { if (it.third.effect < 0) -it.third.effect else 0.0 })
        return Statement(
            id = head[0] as String,
            name = head[1] as? String ?: "",
            phone = head[2] as? String,
            kind = head[3] as? String ?: "customer",
            opening = running0,
            rows = rows,
            closing = running,
            invoiceCount = inPeriod.count { !it.third.isVoucher },
            voucherCount = inPeriod.count { it.third.isVoucher },
            debit = debit,
            credit = credit,
            taxTotal = Money.round2(taxTotal),
        )
    }

    // ---------------------------------------------------------------- الفريق

    // ---------------------------------------------------------------- الصلاحيات وكود الدخول

    /**
     * **صفوف الصلاحيات من القاعدة** — `role:key` و`user:key`. الشاشة بتعدّل من هنا، والحكم
     * بيفضل في `allowedFor` (نفس قواعد الويب) — مفيش حساب صلاحية في الشاشة.
     */
    fun permissionRows(): PermissionRows {
        val roles = HashMap<String, Boolean>()
        val users = HashMap<String, Boolean>()
        for (r in sql.query("SELECT scope, ref, key, allowed FROM permissions")) {
            val scope = r[0] as? String ?: continue
            val ref = r[1] as? String ?: continue
            val key = r[2] as? String ?: continue
            val allowed = ((r[3] as? Number)?.toInt() ?: 0) != 0
            if (scope == "user") users["$ref:$key"] = allowed else roles["$ref:$key"] = allowed
        }
        return PermissionRows(roles, users)
    }

    /** فتح/قفل صلاحية. `allowed = null` بيمسح الصف ويرجّع الحكم لافتراضي الدور. */
    fun setPermission(actor: Role, scope: String, ref: String, key: String, allowed: Boolean?): String? {
        if (!capabilities(actor).manageCompany) return "الصلاحيات لصاحب الحساب والمدير بس."
        if (scope != "role" && scope != "user") return "نوع الصلاحية مش معروف."
        if (ref.isBlank()) return "الصلاحية محتاجة دور أو عضو."
        if (PERMISSION_KEYS.none { it.key == key }) return "مفتاح الصلاحية مش معروف: $key"
        // **التحقق من جدول `roles` مش من الـenum** (مراجعة ١ يناير): الوظائف بقت تتضاف وتتحذف من
        // شاشة الصلاحيات، فالوظيفة المخصّصة كانت بتترفض بـ«الدور مش معروف» ومالكها مش فاهم ليه.
        if (scope == "role" && roles().none { it.key == ref }) return "الدور مش معروف."
        if (scope == "user" && members().none { it.id == ref }) return "العضو مش موجود."
        if (allowed == null) {
            sql.exec("DELETE FROM permissions WHERE scope = ? AND ref = ? AND key = ?", listOf(scope, ref, key))
        } else {
            sql.exec(
                "INSERT OR REPLACE INTO permissions(scope, ref, key, allowed, updated_ms) VALUES(?,?,?,?,?)",
                listOf(scope, ref, key, if (allowed) 1 else 0, System.currentTimeMillis()),
            )
        }
        // **ختم الصلاحيات**: أي كتابة صلاحية بتغيّر الختم، فكاش `StoreInfo` بيتحسب من جديد.
        // من غيره، صلاحية مقفولة كانت بتفضل مقروءة «مفتوحة» لحد ما الدور يتغيّر (عيب ٥٤ رجع).
        bumpPermissionStamp()
        logAdd(
            "perm-$scope-$ref-$key", "permission",
            if (allowed == null) "مسح" else "تعديل", permissionLabel(key), null,
            if (allowed == null) "افتراضي الدور" else if (allowed) "مفتوح" else "مقفول",
        )
        return null
    }

    /** **طول كود الدخول** — ٦ على الأقل، ونفس الرقم في `JoinActivity` وفي المولّد. */
    private val CODE_MIN_LEN = 6

    /**
     * **كود دخول للعضو** (قرار مينا ١ يناير): بيتخزن **هاش بس** — مفيش نص صريح في القاعدة ولا
     * في النسخة الاحتياطية، فاللي معاه الملف ما يقدرش يدخل كأي عضو. الكود بيتعرض مرة واحدة
     * وقت الإنشاء، وإعادة التوليد بتلغي القديم.
     */
    fun setMemberCode(actor: Role, memberId: String, code: String, expiresMs: Long?): String? {
        if (!capabilities(actor).manageTeam) return "كود الدخول لصاحب الحساب بس."
        val target = members().firstOrNull { it.id == memberId } ?: return "العضو مش موجود."
        if (target.role == Role.OWNER) return "صاحب الحساب ما بياخدش كود — هو اللي بيوزّع."
        val clean = code.trim()
        // **٦ على الأقل** (٢ يناير ٢٠٢٧): `JoinActivity` بيرفض أقل من ٦، فالكود ٤-٥ كان بيتحفظ
        // ومستحيل حد يدخل بيه — باب مقفول من الناحيتين. الرقم واحد في الاتنين دلوقتي.
        if (clean.length < CODE_MIN_LEN) return "الكود $CODE_MIN_LEN أرقام على الأقل."
        // **PBKDF2-SHA256 بملح لكل عضو** (١ يناير ٢٠٢٧): الهش القديم كان SHA-256 بلا ملح،
        // والهش بيتصدّر في النسخة الاحتياطية — يعني نفس الكود على جهازين ليه نفس الهش،
        // وجدول قيم جاهز يفتح أي كود قصير. الملح بيقتل الاتنين.
        val salt = RoleSwitch.newSalt()
        val h = RoleSwitch.hash(clean, salt)
        // **تكرار الكود**: الهش بقى بملح، فمفيش مقارنة نص — بنقارن مع كل عضو بطريقته.
        val used = sql.query(
            "SELECT COALESCE(code_hash,''), COALESCE(code_salt,'') FROM members WHERE id <> ?",
            listOf(memberId),
        ).any { r ->
            val stored = r[0] as? String ?: ""
            if (stored.isBlank()) false else {
                val theirSalt = r[1] as? String ?: ""
                if (theirSalt.isNotBlank()) RoleSwitch.matches(clean, theirSalt, stored) else sha256(clean) == stored
            }
        }
        if (used) return "الكود ده مستخدم لعضو تاني."
        sql.exec(
            "UPDATE members SET code_hash = ?, code_salt = ?, code_created_ms = ?, expires_ms = ? WHERE id = ?",
            listOf(h, salt, System.currentTimeMillis(), expiresMs, memberId),
        )
        logAdd("member-$memberId", "member", "كود جديد", "كود الدخول", null, "اتغيّر")
        return null
    }

    /** العضو صاحب الكود — `null` لو الكود غلط أو مقفول أو منتهي. */
    fun memberByCode(code: String): Member? {
        val clean = code.trim()
        if (clean.isEmpty()) return null
        // **بملح لكل عضو** (١ يناير ٢٠٢٧): مفيش بحث بالهش — بنلف على الأعضاء (عددهم صغير)
        // وبنقارن بوقت ثابت. الصف القديم بلا ملح (SHA-256) لسه بيفتح، وبيترقّى لملح أول دخول ناجح.
        val rows = sql.query(
            "SELECT id, COALESCE(name,''), COALESCE(phone,''), COALESCE(role,'rep'), COALESCE(locked,0), expires_ms," +
                " COALESCE(code_hash,''), COALESCE(code_salt,'') FROM members",
        )
        for (row in rows) {
            val stored = row[6] as? String ?: ""
            if (stored.isBlank()) continue
            val salt = row[7] as? String ?: ""
            val ok = if (salt.isNotBlank()) {
                RoleSwitch.matches(clean, salt, stored)
            } else {
                val same = java.security.MessageDigest.isEqual(
                    sha256(clean).toByteArray(Charsets.UTF_8), stored.toByteArray(Charsets.UTF_8),
                )
                if (same) {
                    // **ترقية صامتة**: الكود القديم صح — بنعيد هشّه بملح من غير ما نطلب من العضو حاجة.
                    val fresh = RoleSwitch.newSalt()
                    sql.exec(
                        "UPDATE members SET code_hash = ?, code_salt = ? WHERE id = ?",
                        listOf(RoleSwitch.hash(clean, fresh), fresh, row[0] as String),
                    )
                }
                same
            }
            if (!ok) continue
            if (((row[4] as? Number)?.toInt() ?: 0) != 0) return null
            val exp = (row[5] as? Number)?.toLong()
            if (exp != null && exp > 0 && exp < System.currentTimeMillis()) return null
            val key = row[3] as? String ?: "rep"
            return Member(
                id = row[0] as String,
                name = row[1] as? String ?: "",
                phone = row[2] as? String ?: "",
                roleKey = key,
                locked = false,
                roleName = roles().firstOrNull { it.key == key }?.name ?: key,
            )
        }
        return null
    }

    /** **كل الوظائف**: الثمانية الأساسية + اللي عملها المالك، بترتيبها. */
    fun roles(): List<RoleInfo> = sql.query(
        "SELECT key, COALESCE(name,key), COALESCE(built_in,0), COALESCE(sort,0) FROM roles ORDER BY sort, name",
    ).map {
        RoleInfo(
            key = it[0] as String,
            name = it[1] as? String ?: "",
            builtIn = ((it[2] as? Number)?.toInt() ?: 0) != 0,
            sort = (it[3] as? Number)?.toInt() ?: 0,
        )
    }

    /**
     * **وظيفة جديدة** (قرار مينا ١ يناير): الأدوار مش سبعة ثابتين — المالك والمدير يضيفوا مسمّى.
     * المفتاح `custom-<uuid>`، و**الوظيفة تبدأ كله مقفول**: اللي مش في `permissions` يفضل مقفول.
     * بترجّع (الخطأ، المفتاح) — واحدة منهم بس فيها قيمة.
     */
    fun addRole(actor: Role, name: String, permissions: Map<String, Boolean>): Pair<String?, String?> {
        if (!capabilities(actor).manageCompany) return "الوظائف لصاحب الحساب والمدير بس." to null
        val clean = name.trim()
        if (clean.isEmpty()) return "اسم الوظيفة مش فاضي." to null
        if (roles().any { it.name.trim() == clean }) return "فيه وظيفة بنفس الاسم." to null
        val key = "custom-" + java.util.UUID.randomUUID().toString()
        val sort = (roles().maxOfOrNull { it.sort } ?: 0) + 10
        val now = System.currentTimeMillis()
        sql.transaction {
            sql.exec(
                "INSERT INTO roles(key, name, built_in, sort, created_ms) VALUES(?,?,0,?,?)",
                listOf(key, clean, sort, now),
            )
            for (p in PERMISSION_KEYS) {
                val allowed = permissions[p.key] ?: false
                sql.exec(
                    "INSERT OR REPLACE INTO permissions(scope, ref, key, allowed, updated_ms) VALUES('role',?,?,?,?)",
                    listOf(key, p.key, if (allowed) 1 else 0, now),
                )
            }
        }
        logAdd("role-$key", "role", "إضافة", "وظيفة", null, clean)
        // **الوظيفة الجديدة بتكتب ٣٨ صف صلاحية** — فالكاش لازم يتفضّى، وإلا الشاشة تفضل بقايمة
        // الوظائف القديمة.
        bumpPermissionStamp()
        return null to key
    }

    /** حذف وظيفة عملها المالك: ممنوع على الأساسية، وممنوع لو عليها أعضاء. */
    fun removeRole(actor: Role, key: String): String? {
        if (!capabilities(actor).manageCompany) return "الوظائف لصاحب الحساب والمدير بس."
        val role = roles().firstOrNull { it.key == key } ?: return "الوظيفة مش موجودة."
        if (role.builtIn) return "الوظائف الأساسية ما بتتمسحش."
        val count = (sql.query("SELECT COUNT(*) FROM members WHERE role = ?", listOf(key))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
        if (count > 0) return "فيه $count عضو بالوظيفة دي — غيّر وظيفتهم الأول."
        sql.transaction {
            sql.exec("DELETE FROM permissions WHERE scope = 'role' AND ref = ?", listOf(key))
            sql.exec("DELETE FROM roles WHERE key = ?", listOf(key))
        }
        logAdd("role-$key", "role", "حذف", "وظيفة", role.name, null)
        bumpPermissionStamp()
        return null
    }

    /** **وظيفة العضو**: بتقبل أي مفتاح موجود في `roles` — الأساسي أو اللي عمله المالك. */
    fun setMemberRoleKey(actor: Role, memberId: String, nextKey: String): String? {
        if (!capabilities(actor).manageTeam) return "تغيير وظيفة العضو لصاحب الحساب بس."
        val m = members().firstOrNull { it.id == memberId } ?: return "العضو مش موجود."
        if (m.roleKey == "owner") return "صاحب الحساب ما بيتغيّرش."
        if (nextKey == "owner") {
            return "الملكية بتتنقل من شاشة المستخدمين ← «نقل الملكية»، مش بتغيير الوظيفة."
        }
        val target = roles().firstOrNull { it.key == nextKey } ?: return "الوظيفة مش موجودة."
        sql.exec("UPDATE members SET role = ? WHERE id = ?", listOf(nextKey, memberId))
        logAdd("member-$memberId", "member", "تغيير وظيفة", "الوظيفة", m.roleName, target.name)
        // **الوظيفة اتغيّرت ⇒ صلاحياته اتغيّرت** — وجهازه كان بيفضل بالوظيفة القديمة لحد ما
        // التطبيق يتقفل ويفتح.
        bumpPermissionStamp()
        return null
    }

    /** SHA-256 سادس عشري — الهاش الوحيد اللي بيتخزن للكود. */
    private fun sha256(text: String): String {
        val d = java.security.MessageDigest.getInstance("SHA-256").digest(text.toByteArray(Charsets.UTF_8))
        val sb = StringBuilder(d.size * 2)
        for (b in d) sb.append(String.format("%02x", b))
        return sb.toString()
    }

    data class Member(
        val id: String,
        val name: String,
        val phone: String,
        /** **مفتاح الوظيفة** زي ما هو في جدول `roles` — ممكن يكون وظيفة عملها المالك. */
        val roleKey: String,
        val locked: Boolean,
        /** اسم الوظيفة اللي بيتعرض — الأساسية أو اللي المالك سماها. */
        val roleName: String = "",
    ) {
        /** الدور للأربعة الأساسيين — الوظائف الجديدة بترجع مندوب (أقل صلاحية) في الكود القديم. */
        val role: Role get() = Role.of(roleKey)
    }

    fun members(): List<Member> = sql.query(
        "SELECT m.id, COALESCE(m.name,''), COALESCE(m.phone,''), COALESCE(m.role,'rep'), COALESCE(m.locked,0)," +
            " COALESCE(r.name, m.role) FROM members m LEFT JOIN roles r ON r.key = m.role ORDER BY m.created_ms",
        emptyList<String>(),
    ).map {
        Member(
            id = it[0] as String,
            name = it[1] as String? ?: "",
            phone = it[2] as String? ?: "",
            roleKey = it[3] as? String ?: "rep",
            locked = ((it[4] as? Number)?.toInt() ?: 0) != 0,
            roleName = it[5] as? String ?: "",
        )
    }

    /**
     * **إضافة عضو** — صاحب الحساب بس ([teamRefusal]). ما بترجعش معرّف لو مرفوض؛ بترجّع سبب.
     * الأعضاء بيتضافوا **مندوب** دايمًا؛ الترقية من `setMemberRole` وبرضه لصاحب الحساب.
     */
    /**
     * **إضافة عضو بوظيفة** — الوظيفة مفتاح من جدول `roles` (أساسية أو اللي المالك عملها)،
     * مش enum. مفتاح مش موجود = رسالة واضحة بدل ما العضو يتسجل بوظيفة وهمية.
     */
    fun addMember(actor: Role, name: String, phone: String, roleKey: String = Role.REP.key): Pair<String?, String?> {
        teamRefusal(actor, TeamAction.ADD)?.let { return null to it }
        if (name.isBlank()) return null to "اكتب اسم العضو."
        if (roles().none { it.key == roleKey }) return null to "الوظيفة مش موجودة."
        val id = saveMember(name, phone, roleKey)
        // **سجل + ختم** (٢ يناير ٢٠٢٧): إضافة عضو كانت بتغيّر الفريق من غير أي أثر في السجل،
        // ومن غير ما تفضّي كاش الصلاحيات.
        logAdd("member-$id", "member", "إضافة", "عضو", null, "${name.trim()} · $roleKey")
        bumpPermissionStamp()
        return id to null
    }

    /** الكتابة الخام — **مش للشاشات**: استخدم [addMember] اللي بتفحص الصلاحية. */
    internal fun saveMember(name: String, phone: String, roleKey: String, id: String = java.util.UUID.randomUUID().toString()): String {
        sql.exec(
            "INSERT OR REPLACE INTO members(id, name, phone, role, locked, created_ms) VALUES(?,?,?,?,COALESCE((SELECT locked FROM members WHERE id = ?),0),?)",
            listOf(id, name.trim(), phone.trim(), roleKey, id, System.currentTimeMillis()),
        )
        return id
    }

    /**
     * تغيير الوظيفة — **المالك بس**. المفتاح لازم يكون في جدول `roles`، وصاحب الحساب محمي،
     * والملكية بتتنقل من شاشة المستخدمين ← «نقل الملكية» مش من هنا.
     */
    fun setMemberRole(actor: Role, id: String, nextKey: String): String? {
        val m = members().firstOrNull { it.id == id } ?: return "العضو مش موجود."
        if (roles().none { it.key == nextKey }) return "الوظيفة مش موجودة."
        if (actor != Role.OWNER) return "تغيير الأدوار لصاحب الحساب بس."
        if (m.roleKey == Role.OWNER.key || nextKey == Role.OWNER.key) {
            return "الملكية بتتنقل من شاشة المستخدمين ← «نقل الملكية»، مش بتغيير الدور."
        }
        sql.exec("UPDATE members SET role = ? WHERE id = ?", listOf(nextKey, id))
        // **دي اللي الشاشة بتناديها فعلًا** — كانت بلا سجل وبلا تصفير كاش.
        logAdd("member-$id", "member", "تغيير وظيفة", "الوظيفة", m.roleName, nextKey)
        bumpPermissionStamp()
        return null
    }

    /** **قفل/فتح عضو** — صاحب الحساب بس، وعضو المالك ما بيتقفلش. بترجّع سبب الرفض. */
    fun setMemberLocked(actor: Role, id: String, locked: Boolean): String? {
        val target = members().firstOrNull { it.id == id } ?: return "العضو مش موجود."
        teamRefusal(actor, TeamAction.LOCK, target.role)?.let { return it }
        sql.exec("UPDATE members SET locked = ? WHERE id = ?", listOf(if (locked) 1 else 0, id))
        // **القفل بيمنع الدخول بالكود** — أثر في السجل وختم يتفضّي الكاش.
        logAdd("member-$id", "member", if (locked) "قفل" else "فتح", "عضو", target.name, null)
        bumpPermissionStamp()
        return null
    }

    /**
     * **نقل الملكية** (٢ يناير ٢٠٢٧): من عضو مالك لعضو تاني، وبرقم صاحب الحساب.
     *
     * الرسايل في الكود كانت بتقول «الملكية بتتنقل من زر نقل الملكية» **والزر مكانش موجود** —
     * دي الدالة اللي بقت وراه.
     *
     * القواعد:
     * - صاحب الحساب بس، **وبرقمه السري** (`pinOk` بيتحسب في [StoreInfo.checkRolePin]).
     * - **من عضو لعضو**: الجهاز لازم يكون مربوط بعضو **مالك** — الملكية مش صفة جهاز، صفة عضو.
     * - اللي بياخد الملكية لازم يكون عضو موجود **ومش مقفول**.
     * - **اللي ينزل مدير مش يتشال** — تاريخه ومستنداته بتفضل على اسمه.
     */
    fun transferOwnership(actor: Role, deviceMemberId: String?, targetMemberId: String, pinOk: Boolean): String? {
        if (actor != Role.OWNER) return "نقل الملكية لصاحب الحساب بس."
        if (!pinOk) return "الرقم السري غلط — الملكية ما اتنقلتش."
        val me = deviceMemberId?.trim()
        if (me.isNullOrBlank()) {
            return "اربط جهازك بعضو من نوع «مالك» الأول — الملكية بتتنقل من عضو لعضو."
        }
        val current = members().firstOrNull { it.id == me } ?: return "العضو المربوط على الجهاز مش موجود."
        if (current.roleKey != Role.OWNER.key) {
            return "العضو المربوط على الجهاز مش مالك — الملكية بتتنقل من المالك الحالي."
        }
        if (targetMemberId == current.id) return "ما ينفعش تنقل الملكية لنفسك."
        val target = members().firstOrNull { it.id == targetMemberId } ?: return "العضو مش موجود."
        if (target.locked) return "العضو مقفول — افتحه الأول وبعدها انقل له الملكية."
        sql.transaction {
            sql.exec("UPDATE members SET role = ? WHERE id = ?", listOf(Role.MANAGER.key, current.id))
            sql.exec("UPDATE members SET role = ? WHERE id = ?", listOf(Role.OWNER.key, target.id))
        }
        logAdd("member-${current.id}", "member", "نقل الملكية", "الوظيفة", current.roleName, Role.MANAGER.label)
        logAdd("member-${target.id}", "member", "نقل الملكية", "الوظيفة", target.roleName, Role.OWNER.label)
        bumpPermissionStamp()
        return null
    }

    /** خلية رقمية من نتيجة استعلام: صفر لو فاضية، ومقرّبة زي باقي الأرقام. */
    private fun cellNum(v: Any?): Double = Money.round2((v as? Number)?.toDouble() ?: 0.0)

    /** نتيجة تصدير مستندات العضو: كام فاتورة وكام سند طلعوا في الملف. */
    data class MemberDocs(val invoices: Int, val vouchers: Int) {
        val total: Int get() = invoices + vouchers
    }

    /**
     * **نسخة العضو من شغله** (٢ يناير ٢٠٢٧): مستنداته هو بس — الفواتير اللي كتبها أو اللي هو مندوبها
     * (`created_by` أو `rep_id`)، والسندات اللي كتبها، وبنود فواتيره.
     *
     * **مش نسخة الشركة**: مفيش عملاء ولا أصناف ولا قوايم أسعار ولا أرصدة ولا إعدادات — دي ملك صاحب
     * الحساب، والنسخة الكاملة بتطلع من شاشة النسخ الاحتياطي. والملف **مش للاستعادة**: شكله
     * `_kind = "member-documents"` عشان اللي يفتحه يعرف إنه مستخرج مش نسخة.
     *
     * العضو اللي اتشال صفّه من `members` ومستنداته لسه باسم معرّفه، فالتصدير شغال ليه برضه.
     *
     * @return (العدد، رسالة الرفض) — واحد منهم بس.
     */
    fun exportMemberDocuments(memberId: String?, out: OutputStream): Pair<MemberDocs?, String?> {
        val me = memberId?.trim()
        if (me.isNullOrBlank()) return null to "مفيش عضو مربوط على الجهاز ده."
        val member = members().firstOrNull { it.id == me }
        if (member != null && member.roleKey == Role.OWNER.key) {
            return null to "دي مستندات صاحب الحساب — نسخة الشركة بتطلع من شاشة النسخ الاحتياطي."
        }
        val invoices = sql.query(
            "SELECT id, COALESCE(number,''), COALESCE(type,''), COALESCE(party_name,''), COALESCE(created_at,'')," +
                " COALESCE(subtotal,0), COALESCE(discount,0), COALESCE(extra_charges,0), COALESCE(total,0)," +
                " COALESCE(tax_amount,0), COALESCE(paid,0), COALESCE(notes,''), COALESCE(rep_name,'')," +
                " COALESCE(commission_rate,0), COALESCE(commission_amount,0), COALESCE(footer_note,'')" +
                " FROM invoices WHERE COALESCE(kept,1) = 1 AND (created_by = ? OR rep_id = ?)" +
                " ORDER BY COALESCE(created_ms,0), id",
            listOf(me, me),
        )
        val vouchers = sql.query(
            "SELECT p.id, COALESCE(p.number,''), COALESCE(p.created_at,''), COALESCE(p.amount,0)," +
                " COALESCE(p.method,''), COALESCE(p.direction,''), COALESCE(pt.name,'')" +
                " FROM payments p LEFT JOIN parties pt ON pt.id = p.party_id WHERE p.created_by = ?" +
                " ORDER BY COALESCE(p.created_ms,0), p.id",
            listOf(me),
        )
        if (invoices.isEmpty() && vouchers.isEmpty()) {
            return null to "مفيش مستندات باسمك على الجهاز ده — مفيش حاجة تطلع."
        }
        val root = JSONObject()
        root.put("_kind", "member-documents")
        root.put("_note", "نسخة من مستندات العضو بس — مش نسخة احتياطية للشركة، وما تتركبش كاستعادة.")
        root.put("_generated_at", nowIso())
        root.put(
            "_member",
            JSONObject().apply {
                put("id", me)
                put("name", member?.name ?: "")
            },
        )
        val invArr = JSONArray()
        for (r in invoices) {
            val id = r[0] as String
            val row = JSONObject()
            row.put("id", id)
            row.put("number", r[1] as? String ?: "")
            row.put("type", r[2] as? String ?: "")
            row.put("party_name", r[3] as? String ?: "")
            row.put("created_at", r[4] as? String ?: "")
            row.put("subtotal", cellNum(r[5]))
            row.put("discount", cellNum(r[6]))
            row.put("extra_charges", cellNum(r[7]))
            row.put("total", cellNum(r[8]))
            row.put("tax_amount", cellNum(r[9]))
            row.put("paid", cellNum(r[10]))
            row.put("notes", r[11] as? String ?: "")
            row.put("rep_name", r[12] as? String ?: "")
            row.put("commission_rate", cellNum(r[13]))
            row.put("commission_amount", cellNum(r[14]))
            row.put("footer_note", r[15] as? String ?: "")
            val items = JSONArray()
            for (it in sql.query(
                "SELECT COALESCE(product_name,''), COALESCE(unit,''), COALESCE(qty,0), COALESCE(price,0)," +
                    " COALESCE(total,0), COALESCE(discount_amount,0) FROM invoice_items" +
                    " WHERE invoice_id = ? ORDER BY id",
                listOf(id),
            )) {
                items.put(
                    JSONObject().apply {
                        put("product_name", it[0] as? String ?: "")
                        put("unit", it[1] as? String ?: "")
                        put("qty", cellNum(it[2]))
                        put("price", cellNum(it[3]))
                        put("total", cellNum(it[4]))
                        put("discount_amount", cellNum(it[5]))
                    },
                )
            }
            row.put("items", items)
            invArr.put(row)
        }
        val payArr = JSONArray()
        for (r in vouchers) {
            payArr.put(
                JSONObject().apply {
                    put("id", r[0] as String)
                    put("number", r[1] as? String ?: "")
                    put("created_at", r[2] as? String ?: "")
                    put("amount", cellNum(r[3]))
                    put("method", r[4] as? String ?: "")
                    put("direction", r[5] as? String ?: "")
                    put("party_name", r[6] as? String ?: "")
                },
            )
        }
        root.put("invoices", invArr)
        root.put("vouchers", payArr)
        root.put(
            "_counts",
            JSONObject().apply {
                put("invoices", invArr.length())
                put("vouchers", payArr.length())
            },
        )
        out.write(root.toString(2).toByteArray(Charsets.UTF_8))
        out.flush()
        return MemberDocs(invArr.length(), payArr.length()) to null
    }

    /** إزالة عضو — المالك بس، وما بيشيلش نفسه. */
    fun removeMember(actor: Role, id: String, isSelf: Boolean): String? {
        if (!canRemoveMember(actor, isSelf)) return "إزالة الأعضاء لصاحب الحساب بس، وما بيشيلش نفسه."
        val target = members().firstOrNull { it.id == id } ?: return "العضو مش موجود."
        teamRefusal(actor, TeamAction.REMOVE, target.role)?.let { return it }
        sql.transaction {
            sql.exec("DELETE FROM members WHERE id = ?", listOf(id))
            // **تخصيصه بالاسم بيتشال معاه**: صفوف `user:<id>:<key>` بلا عضو تفضل في القاعدة
            // والنسخة الاحتياطية، ولو نفس المعرّف رجع يوم تبقى صلاحياته القديمة شغالة.
            sql.exec("DELETE FROM permissions WHERE scope = 'user' AND ref = ?", listOf(id))
        }
        logAdd("member-$id", "member", "حذف", "عضو", target.name, null)
        bumpPermissionStamp()
        return null
    }

    /**
     * **الملخص فوق القايمة بيتبع الفلتر** (قرار مينا ١ يناير ٢٠٢٧): نفس `partyWhere` اللي القايمة
     * بتقرا منه — فالعدد والإجمالي بيقولوا اللي معروض على الشاشة، مش كل الأطراف.
     */
    fun partyTotalsFiltered(f: PartyFilter): Pair<Double, Int> {
        val (where, args) = partyWhere(f)
        val r = sql.query("SELECT COALESCE(SUM(balance),0), COUNT(*) FROM parties WHERE $where", args).firstOrNull()
        return ((r?.get(0) as? Number)?.toDouble() ?: 0.0) to ((r?.get(1) as? Number)?.toInt() ?: 0)
    }

    /** إجمالي كل أطراف النوع — من غير فلتر. */
    fun partyTotals(kind: String): Pair<Double, Int> = partyTotalsFiltered(PartyFilter(kind = kind))

    /**
     * **قيمة المخزون بالفلتر** = مجموع (الرصيد المعروض × التكلفة) — الرقم اللي الشاشة بتعرضه
     * كقيمة مخزون. التكلفة المجهولة (`NULL`) بتتحسب **صفر** في القيمة بس، ومش بتتشال من العدد.
     * @return (القيمة، عدد الأصناف)
     */
    /** **ختم الصلاحيات** — بيتقرا في كاش `StoreInfo` عشان أي تعديل يبان فورًا. */
    fun permissionStamp(): String =
        try { sql.query("SELECT value FROM meta WHERE key = 'perm_stamp'").firstOrNull()?.get(0) as? String ?: "0" }
        catch (e: Throwable) { "0" }

    /**
     * **ختم الصلاحيات**: أي حاجة بتغيّر مين مسموح له لازم تغيّر الختم، وإلا كاش `StoreInfo`
     * بيفضل يرجّع الحكم القديم لحد ما التطبيق يتقفل (٢ يناير ٢٠٢٧).
     *
     * الختم **فريد مش وقت**: العمليتين ممكن يحصلوا في نفس المللي ثانية، والختم اللي ما بيتغيّرش
     * معناه كاش قديم.
     */
    private fun bumpPermissionStamp() {
        val next = System.currentTimeMillis().toString() + "-" + java.util.UUID.randomUUID().toString().take(8)
        try { putMeta("perm_stamp", next) } catch (ignored: Throwable) {}
    }

    /** نتيجة دمج جدول واحد: اللي اتكتب · اللي اتساب (قديم) · اللي مش بتاع الشركة. */
    data class MergeStats(val table: String, val applied: Int, val skipped: Int, val otherCompany: Int) {
        val total: Int get() = applied + skipped + otherCompany
    }

    /**
     * **دمج صفوف جدول جاي من جهاز تاني** (٢ يناير ٢٠٢٧) — أساس مزامنة الشركات بالملف المشترك.
     *
     * القواعد في [SyncMerge]: الأحدث بيكسب · التعادل بيسيب المحلي · صف شركة تانية ما بيتلمسش ·
     * الحسابات المشتقة (رصيد الطرف · كمية الصنف) بتتحسب محليًا بعد الدمج مش بتتاخد من الملف ·
     * الحذف ناعم (مفيش `DELETE` هنا).
     */
    fun mergeIncoming(exportTable: String, rows: List<JSONObject>): MergeStats {
        val local = SyncMerge.localTable(exportTable)
            ?: return MergeStats(exportTable, 0, rows.size, 0)
        var applied = 0
        var skipped = 0
        var other = 0
        val touchedParties = ArrayList<String>()
        val touchedItems = ArrayList<String>()
        for (row in rows) {
            val id = row.optString("id", "")
            if (id.isBlank()) { skipped++; continue }
            // **مفيش دمج بين شركتين**: صف شركة تانية ما بيتلمسش أصلًا.
            val rowCompany = row.optString("company_id", "").ifBlank { DEFAULT_COMPANY_ID }
            if (rowCompany != companyId()) { other++; continue }
            if (!SyncMerge.take(SyncMerge.stampOf(row), localStampOf(local, id))) { skipped++; continue }
            // **الصف بيتكتب في الشرائح زي أي حفظ عادي** (عيب ٥٧): `storeRow` بتكتب في جدول
            // القراءة بس، والشرائح هي مصدر النسخة الاحتياطية وإعادة البناء. من غير السطر ده
            // الصف المدمج كان بيضيع من أول ملف نسخة يطلع من الجهاز، وأي إعادة بناء من الشرائح
            // (`rebuildProjectionsFromChunks`) بتمسحه هو ورصيده. نفس ترتيب `saveParty`:
            // الشرائح الأول، وبعدها الجدول.
            putFileRow(exportTable, row, id)
            storeRow(exportTable, row)
            applied++
            if (local == "parties") touchedParties.add(id) else touchedItems.add(id)
        }
        // **الاشتقاق محلي**: الرصيد والكمية من المستندات والحركات، مش من الملف.
        if (touchedParties.isNotEmpty()) {
            recomputeAffected(
                invoiceIds = emptyList<String>(),
                partyKeys = touchedParties,
                productIds = emptyList<String>(),
                numberGroups = emptyList<Pair<String, String>>(),
            )
        }
        if (touchedItems.isNotEmpty()) recomputeStock(touchedItems)
        return MergeStats(exportTable, applied, skipped, other)
    }

    /**
     * **صف في شرائح الملف**: يستبدل صف بنفس المعرّف لو موجود، وإلا بيضيفه في آخر الجدول.
     * الشرائح هي اللي بتتصدّر مع النسخة وبيتبني منها الجدول — فأي كتابة في الجدول لازم تعدّي منها.
     */
    private fun putFileRow(table: String, row: JSONObject, id: String) {
        val seq = chunkOf(table, id)
        if (seq != null) {
            rewriteRows(table, { it.optString("id") == id }, listOf(row), setOf(seq))
        } else {
            appendRow(table, row)
        }
    }

    /** ختم الصف المحلي، أو صفر لو مش موجود (يعني أي صف جاي أحدث منه). */
    private fun localStampOf(localTable: String, id: String): Long = try {
        val q = if (localTable == "parties" || localTable == "products") {
            "SELECT COALESCE(updated_ms, created_ms, 0) FROM " + localTable + " WHERE id = ? LIMIT 1"
        } else {
            "SELECT COALESCE(created_ms, 0) FROM " + localTable + " WHERE id = ? LIMIT 1"
        }
        (sql.query(q, listOf(id)).firstOrNull()?.get(0) as? Number)?.toLong() ?: 0L
    } catch (e: Throwable) {
        0L
    }

    /** **قيمة المخزون بسعر البيع** — نفس فلتر القايمة ونفس صفوفها. */
    fun itemSaleValueTotal(filter: ItemFilter): Double {
        val (where, args) = itemWhere(filter)
        val r = sql.query(
            "SELECT COALESCE(SUM(COALESCE(qty_on_hand,0) * COALESCE(sale_price,0)),0) FROM products WHERE $where",
            args,
        ).firstOrNull()
        return Money.round2((r?.get(0) as? Number)?.toDouble() ?: 0.0)
    }

    fun itemValueTotals(filter: ItemFilter): Pair<Double, Int> {
        val (where, args) = itemWhere(filter)
        val r = sql.query(
            "SELECT COALESCE(SUM(COALESCE(qty_on_hand,0) * COALESCE(cost_price,0)),0), COUNT(*) FROM products WHERE $where",
            args,
        ).firstOrNull()
        return Money.round2((r?.get(0) as? Number)?.toDouble() ?: 0.0) to ((r?.get(1) as? Number)?.toInt() ?: 0)
    }

    // ---------------------------------------------------------------- التقارير

    data class Totals(
        val from: String,
        val to: String,
        val sales: Double,
        val returns: Double,
        val net: Double,
        val purchases: Double,
        val purchaseReturns: Double,
        val invoices: Int,
        /**
         * **صافي ضريبة القيمة المضافة في الفترة** = ضريبة المبيعات - ضريبة مرتجع البيع.
         * الضريبة **جوه** المبيعات والمرتجعات (زي ما هي في إجمالي المستند)، فالسطر ده
         * بيقول نصيبها بس — مش بيتضاف على الصافي تاني.
         */
        val tax: Double = 0.0,
        /**
         * **ضريبة المشتريات الصافية في الفترة** = ضريبة المشتريات - ضريبة مرتجع المشتريات.
         * بتعرض في تقرير المشتريات كسطر «ضريبة مشتريات»، وبتتخصم من ضريبة المبيعات لو حسبنا
         * الضريبة المستحقة بعدين (الحساب نفسه مش هنا).
         */
        val taxPurchases: Double = 0.0,
    )

    /**
     * مجاميع فترة (يوم القاهرة). البيع موجب دايمًا والمرتجع سطر لوحده، والصافي = البيع - المرتجعات
     * (قاعدة مينا: «الصافي بعد المرجعات»). المستند المكرر (`kept = 0`) مش بيتحسب.
     */
    fun totals(fromDay: String, toDay: String): Totals {
        val r = sql.query(
            """SELECT
                 COALESCE(SUM(CASE WHEN type IN ('cash_sale','credit_sale') THEN total ELSE 0 END), 0),
                 COALESCE(SUM(CASE WHEN type = 'sale_return' THEN total ELSE 0 END), 0),
                 COALESCE(SUM(CASE WHEN type = 'purchase' THEN total ELSE 0 END), 0),
                 COALESCE(SUM(CASE WHEN type = 'purchase_return' THEN total ELSE 0 END), 0),
                 COUNT(*),
                 COALESCE(SUM(CASE WHEN type IN ('cash_sale','credit_sale') THEN COALESCE(tax_amount,0) ELSE 0 END), 0),
                 COALESCE(SUM(CASE WHEN type = 'sale_return' THEN COALESCE(tax_amount,0) ELSE 0 END), 0),
                 COALESCE(SUM(CASE WHEN type = 'purchase' THEN COALESCE(tax_amount,0) ELSE 0 END), 0),
                 COALESCE(SUM(CASE WHEN type = 'purchase_return' THEN COALESCE(tax_amount,0) ELSE 0 END), 0)
               FROM invoices
               WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
                 AND """ + companyClause(),
            listOf(fromDay, toDay),
        ).firstOrNull()
        val sales = (r?.get(0) as? Number)?.toDouble() ?: 0.0
        val returns = (r?.get(1) as? Number)?.toDouble() ?: 0.0
        return Totals(
            from = fromDay, to = toDay,
            sales = Money.round2(sales),
            returns = Money.round2(returns),
            net = Money.round2(sales - returns),
            purchases = Money.round2((r?.get(2) as? Number)?.toDouble() ?: 0.0),
            purchaseReturns = Money.round2((r?.get(3) as? Number)?.toDouble() ?: 0.0),
            invoices = (r?.get(4) as? Number)?.toInt() ?: 0,
            tax = Money.round2(
                ((r?.get(5) as? Number)?.toDouble() ?: 0.0) - ((r?.get(6) as? Number)?.toDouble() ?: 0.0),
            ),
            taxPurchases = Money.round2(
                ((r?.get(7) as? Number)?.toDouble() ?: 0.0) - ((r?.get(8) as? Number)?.toDouble() ?: 0.0),
            ),
        )
    }

    data class DayRow(val day: String, val sales: Double, val returns: Double, val net: Double, val invoices: Int)

    /** مجاميع يوم بيوم لآخر فترة — للقايمة تحت الملخص. */
    /** سطر تقرير صنف: الكمية والبيع والتكلفة والربح في فترة. */
    data class ItemReportRow(
        val productId: String,
        val name: String,
        val qty: Double,
        val sales: Double,
        val cost: Double,
        val profit: Double,
    )

    /**
     * **تقرير الأصناف** لفترة (يوم القاهرة): البيع والمرتجع بإشاراتهم، والتكلفة من `unit_cost`
     * المسجّل على بند المستند نفسه (مش تكلفة الصنف النهاردة).
     */
    fun itemReport(fromDay: String, toDay: String, limit: Int = 200): List<ItemReportRow> =
        sql.query(
            """SELECT COALESCE(t.product_id, ''), COALESCE(MAX(p.name), MAX(t.product_name), ''),
                      COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.qty * COALESCE(t.unit_factor,1)
                                        WHEN i.type = 'sale_return' THEN -t.qty * COALESCE(t.unit_factor,1) ELSE 0 END), 0),
                      COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.total
                                        WHEN i.type = 'sale_return' THEN -t.total ELSE 0 END), 0),
                      -- **التكلفة زي الويب: الكمية × التكلفة المسجّلة، من غير معامل الوحدة** — الويب
                      -- بيضرب في `unit_factor` في الكمية المعروضة بس (accounting.ts: documentProfit).
                      COALESCE(SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN t.qty * COALESCE(t.unit_cost,0)
                                        WHEN i.type = 'sale_return' THEN -t.qty * COALESCE(t.unit_cost,0) ELSE 0 END), 0)
               FROM invoice_items t
               JOIN invoices i ON i.id = t.invoice_id
               LEFT JOIN products p ON p.id = t.product_id
               WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                 AND """ + companyClause("i") + """
               GROUP BY COALESCE(t.product_id, '')
               ORDER BY 4 DESC LIMIT ?""",
            listOf(fromDay, toDay, limit),
        ).map {
            val sales = Money.round2((it[3] as? Number)?.toDouble() ?: 0.0)
            val cost = Money.round2((it[4] as? Number)?.toDouble() ?: 0.0)
            ItemReportRow(
                productId = it[0] as? String ?: "",
                name = it[1] as? String ?: "",
                qty = Money.round2((it[2] as? Number)?.toDouble() ?: 0.0),
                sales = sales,
                cost = cost,
                profit = Money.round2(sales - cost),
            )
        }

    data class LineSumStats(
        val invoices: Int,
        val withLines: Int,
        val disagree: Int,
        val zeroLines: Int,
        val largestId: String,
        val largestNumber: String,
        val largestTotal: Double,
        val largestLines: Double,
    )

    /**
     * **فحص: إجمالي كل فاتورة مقابل مجموع بنودها بعد الاستيراد** — عشان يتقارن بالملف الأصلي
     * قبل ما يتقال أي كلام. الخلاف في المصدر مش عيب عندنا؛ الخلاف بعد الاستيراد بس هو العيب.
     */
    fun lineSumCheck(): LineSumStats {
        val rows = sql.query(
            """SELECT i.id, COALESCE(i.number,''), COALESCE(i.total,0),
                      COALESCE((SELECT SUM(t.total) FROM invoice_items t WHERE t.invoice_id = i.id), 0),
                      (SELECT COUNT(*) FROM invoice_items t WHERE t.invoice_id = i.id)
               FROM invoices i
               WHERE COALESCE(i.kept,1) = 1 AND i.type IN ('cash_sale','credit_sale','sale_return')""",
            emptyList<String>(),
        )
        var withLines = 0
        var disagree = 0
        var zeroLines = 0
        var best = 0.0
        var bId = ""
        var bNumber = ""
        var bTotal = 0.0
        var bLines = 0.0
        for (r in rows) {
            val id = r[0] as String
            val number = r[1] as? String ?: ""
            val total = (r[2] as? Number)?.toDouble() ?: 0.0
            val lines = (r[3] as? Number)?.toDouble() ?: 0.0
            val count = (r[4] as? Number)?.toInt() ?: 0
            if (count == 0) { zeroLines++; continue }
            withLines++
            val diff = Math.abs(total - lines)
            if (diff > 0.005) {
                disagree++
                if (diff > best) { best = diff; bId = id; bNumber = number; bTotal = total; bLines = lines }
            }
        }
        return LineSumStats(rows.size, withLines, disagree, zeroLines, bId, bNumber, bTotal, bLines)
    }

    /**
     * **ربح الفواتير على مستوى المستند** — مسار حساب تاني مستقل عن `itemProfitReport`،
     * والاتنين لازم يتساووا. ده الاختبار الدائم إن ربح الأصناف ما يضيعش قرش.
     */
    fun invoiceProfitTotal(fromDay: String, toDay: String): Double {
        val rows = sql.query(
            """SELECT i.id, i.type, COALESCE(i.discount,0), COALESCE(i.extra_charges,0),
                      COALESCE(i.extra_charges_raw,''),
                      (SELECT COALESCE(SUM(t.total),0) FROM invoice_items t WHERE t.invoice_id = i.id),
                      (SELECT COALESCE(SUM(t.total),0) FROM invoice_items t WHERE t.invoice_id = i.id
                         AND COALESCE(t.unit_cost,0) > 0),
                      (SELECT COALESCE(SUM(t.qty * t.unit_cost),0) FROM invoice_items t WHERE t.invoice_id = i.id
                         AND COALESCE(t.unit_cost,0) > 0),
                      COALESCE(i.tax_amount,0)
               FROM invoices i
               WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                 AND """ + companyClause("i") + """
                 AND i.type IN ('cash_sale','credit_sale','sale_return')""",
            listOf(fromDay, toDay),
        )
        var total = 0.0
        for (r in rows) {
            val isReturn = (r[1] as? String) == "sale_return"
            val sign = if (isReturn) -1.0 else 1.0
            val discount = (r[2] as? Number)?.toDouble() ?: 0.0
            val extras = (r[3] as? Number)?.toDouble() ?: 0.0
            val tax = taxOfDocument((r[8] as? Number)?.toDouble(), r[4] as? String)
            val value = (r[5] as? Number)?.toDouble() ?: 0.0
            val costedValue = (r[6] as? Number)?.toDouble() ?: 0.0
            val cost = (r[7] as? Number)?.toDouble() ?: 0.0
            if (value <= 0.0) continue
            // المرتجع نصيبه من خصم الأصل بيتحسب في المسار التاني؛ هنا مفيش مرجع في ملف مينا.
            val adjust = if (isReturn) 0.0 else extras - discount - tax
            total += sign * (costedValue - cost) + adjust * costedValue / value
        }
        return Money.round2(total)
    }

    /** صف ربح: عميل أو فاتورة — بنفس حساب `invoiceProfitTotal` بالحرف. */
    data class ProfitRow(
        val id: String,
        val name: String,
        val documents: Int,
        val sales: Double,
        val cost: Double,
        val profit: Double,
    )

    /** ربح مستند واحد قبل التجميع. */
    private data class InvoiceProfit(
        val id: String,
        val partyId: String,
        val partyName: String,
        val sales: Double,
        val cost: Double,
        val profit: Double,
    )

    /**
     * **ربح كل مستند** — نفس معادلة [invoiceProfitTotal] بالحرف: التكلفة من `unit_cost` المسجّل
     * على البند، والخصم والإضافات والضريبة بتتوزّع على نسبة البند من إجمالي المستند. المرتجع
     * بإشارة سالبة، فمجموع الربح هنا = [invoiceProfitTotal] على نفس الفترة.
     */
    private fun profitPerInvoice(fromDay: String, toDay: String): List<InvoiceProfit> {
        val rows = sql.query(
            """SELECT i.id, COALESCE(i.party_id,''),
                      -- **الاسم الحالي للعميل** — مش الاسم المتجمّد على الفاتورة وقت الحفظ
                      COALESCE(NULLIF(TRIM(p.name),''), i.party_name, ''), COALESCE(i.type,''),
                      COALESCE(i.discount,0), COALESCE(i.extra_charges,0), COALESCE(i.extra_charges_raw,''),
                      (SELECT COALESCE(SUM(t.total),0) FROM invoice_items t WHERE t.invoice_id = i.id),
                      (SELECT COALESCE(SUM(t.total),0) FROM invoice_items t WHERE t.invoice_id = i.id
                         AND COALESCE(t.unit_cost,0) > 0),
                      (SELECT COALESCE(SUM(t.qty * t.unit_cost),0) FROM invoice_items t WHERE t.invoice_id = i.id
                         AND COALESCE(t.unit_cost,0) > 0),
                      COALESCE(i.tax_amount,0)
               FROM invoices i
               LEFT JOIN parties p ON p.id = i.party_id
               WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                 AND """ + companyClause("i") + """
                 AND i.type IN ('cash_sale','credit_sale','sale_return')""",
            listOf(fromDay, toDay),
        )
        val out = ArrayList<InvoiceProfit>(rows.size)
        for (r in rows) {
            val isReturn = (r[3] as? String) == "sale_return"
            val sign = if (isReturn) -1.0 else 1.0
            val discount = (r[4] as? Number)?.toDouble() ?: 0.0
            val extras = (r[5] as? Number)?.toDouble() ?: 0.0
            val tax = taxOfDocument((r[10] as? Number)?.toDouble(), r[6] as? String)
            val value = (r[7] as? Number)?.toDouble() ?: 0.0
            val costedValue = (r[8] as? Number)?.toDouble() ?: 0.0
            val cost = (r[9] as? Number)?.toDouble() ?: 0.0
            if (value <= 0.0) continue
            val adjust = if (isReturn) 0.0 else extras - discount - tax
            val profit = sign * (costedValue - cost) + adjust * costedValue / value
            out.add(
                InvoiceProfit(
                    id = r[0] as? String ?: "",
                    partyId = r[1] as? String ?: "",
                    partyName = r[2] as? String ?: "",
                    sales = Money.round2(sign * value),
                    cost = Money.round2(sign * cost),
                    profit = Money.round2(profit),
                ),
            )
        }
        return out
    }

    /** **ربح العملاء** لفترة — الأعلى ربحًا الأول. المرتجع بيقلّل ربح عميله. */
    fun profitByCustomer(fromDay: String, toDay: String, limit: Int = 200): List<ProfitRow> {
        val acc = LinkedHashMap<String, DoubleArray>()
        val names = HashMap<String, String>()
        for (r in profitPerInvoice(fromDay, toDay)) {
            val key = r.partyId.ifBlank { r.partyName }
            if (key.isBlank()) continue
            if (names[key].isNullOrBlank()) names[key] = r.partyName
            val a = acc.getOrPut(key) { DoubleArray(4) }
            a[0] += r.sales
            a[1] += r.cost
            a[2] += r.profit
            a[3] += 1.0
        }
        return acc.entries.map { (key, v) ->
            ProfitRow(key, names[key] ?: "", v[3].toInt(), Money.round2(v[0]), Money.round2(v[1]), Money.round2(v[2]))
        }.sortedWith(compareByDescending<ProfitRow> { it.profit }.thenBy { it.id }).take(limit)
    }

    /** **ربح الفواتير** لفترة — الأعلى ربحًا الأول (مش بالكمية). */
    fun profitByInvoice(fromDay: String, toDay: String, limit: Int = 200): List<ProfitRow> =
        profitPerInvoice(fromDay, toDay)
            .map { ProfitRow(it.id, it.partyName, 1, it.sales, it.cost, it.profit) }
            .sortedWith(compareByDescending<ProfitRow> { it.profit }.thenBy { it.id })
            .take(limit)

    // ---------------------------------------------------------------- قوايم الأسعار

    /** قايمة أسعار مسمّاة: اسمها وعدد الأصناف اللي فيها سعر. */
    data class PriceList(val id: String, val name: String, val isDefault: Boolean, val itemCount: Int)

    /** القوايم مرتبة: الافتراضية الأول، وبعدها بالاسم. */
    fun priceLists(): List<PriceList> = sql.query(
        "SELECT l.id, COALESCE(l.name,''), COALESCE(l.is_default,0), " +
            "(SELECT COUNT(*) FROM price_list_prices p WHERE p.list_id = l.id) " +
            "FROM price_lists l WHERE " + companyClause("l") + " ORDER BY COALESCE(l.is_default,0) DESC, l.name",
        emptyList<String>(),
    ).map {
        PriceList(
            id = it[0] as? String ?: "",
            name = it[1] as? String ?: "",
            isDefault = ((it[2] as? Number)?.toInt() ?: 0) != 0,
            itemCount = (it[3] as? Number)?.toInt() ?: 0,
        )
    }

    /** سعر كل صنف في قايمة: `productId -> price`. */
    fun listPrices(listId: String): Map<String, Double> = sql.query(
        "SELECT product_id, price FROM price_list_prices WHERE list_id = ?",
        listOf(listId),
    ).associate { (it[0] as? String ?: "") to ((it[1] as? Number)?.toDouble() ?: 0.0) }

    /** سعر الصنف في القايمة — `null` يعني مفيش سعر مسجّل (ما نستنبطش سعر من غيره). */
    fun listPrice(listId: String, productId: String): Double? =
        (sql.query(
            "SELECT price FROM price_list_prices WHERE list_id = ? AND product_id = ? LIMIT 1",
            listOf(listId, productId),
        ).firstOrNull()?.get(0) as? Number)?.toDouble()

    /** القايمة الافتراضية (اللي بتتطبق لو العميل مش مربوط بقايمة). */
    fun defaultPriceList(): PriceList? = priceLists().firstOrNull { it.isDefault }

    /** قايمة العميل — `null` لو مش مربوط. */
    fun partyPriceList(partyId: String): String? {
        val listId = sql.query("SELECT price_list_id FROM parties WHERE id = ? LIMIT 1", listOf(partyId))
            .firstOrNull()?.get(0) as? String ?: return null
        // **الرابط الميت ما بيتعتمدش**: لو القايمة اتشالت، العميل بيرجع للقايمة الافتراضية.
        val exists = sql.query("SELECT 1 FROM price_lists WHERE id = ? LIMIT 1", listOf(listId)).isNotEmpty()
        return if (exists) listId else null
    }

    /** السعر اللي الفاتورة بتبدأ بيه للعميل ده: قايمته، وإلا الافتراضية. */
    fun priceFor(partyId: String?, productId: String): Double? {
        val own = partyId?.let { partyPriceList(it) }
        if (own != null) listPrice(own, productId)?.let { return it }
        val def = defaultPriceList() ?: return null
        return listPrice(def.id, productId)
    }

    /**
     * **آخر سعر اتباع بيه الصنف للعميل ده** — من بنود فواتير البيع المحفوظة (نقدي وآجل)، الأحدث الأول.
     * ده مش سعر القايمة: ده اللي اتباع فعلًا.
     */
    fun lastSoldPrice(partyId: String, productId: String): Double? = sql.query(
        "SELECT COALESCE(t.price,0) FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id " +
            "WHERE i.party_id = ? AND t.product_id = ? AND COALESCE(i.kept,1) = 1 " +
            "AND i.type IN ('cash_sale','credit_sale') " +
            "ORDER BY COALESCE(i.created_ms,0) DESC, i.id DESC LIMIT 1",
        listOf(partyId, productId),
    ).firstOrNull()?.get(0)?.let { (it as? Number)?.toDouble() }?.takeIf { it > 0 }

    /**
     * **ترتيب السعر على بند البيع** (قرار مينا ٨ ديسمبر، «تمام»):
     * سعر قايمة العميل لو أكبر من صفر ← آخر سعر اتباع للعميل ده ← سعر بيع الصنف.
     * الصفر في القايمة معناه «امشي للي بعده»، مش «بلاش».
     */
    fun suggestedPrice(partyId: String?, productId: String): Double? {
        val listId = partyId?.let { partyPriceList(it) } ?: defaultPriceList()?.id
        val fromList = listId?.let { listPrice(it, productId) } ?: 0.0
        if (fromList > 0) return fromList
        if (partyId != null) lastSoldPrice(partyId, productId)?.let { return it }
        return salePrice(productId).takeIf { it > 0 }
    }

    /**
     * **سعر بداية السطر على حسب الوحدة** — معادلة واحدة للاتجاهين (كرتونة وراجع على القطعة).
     *
     * الترتيب: **قايمة سعر العميل × المعامل** ← **سعر الكرتونة المنشور** ← **سعر القطعة × المعامل**.
     * المعامل ١ يعني قطعة، والسعر بيرجع لسعر القطعة زي ما هو (مش بيفضل سعر الكرتونة).
     *
     * السبب: السطر المالي في الـcore = `qty × price` **من غير معامل**، فالمعامل لازم يكون جوّه
     * السعر. والشرط القديم في الشاشة كان بيحط سعر الكرتونة في اتجاه واحد بس، فصنف كرتونته
     * بلا سعر كان بيتطبع بسعر القطعة (٣٣ بدل ١٦٥٠)، والرجوع للقطعة كان بيسيب سعر الكرتونة.
     */
    fun lineStartPrice(partyId: String?, productId: String, factor: Double): Double? {
        val f = if (factor > 1.0) factor else 1.0
        val listId = partyId?.let { partyPriceList(it) } ?: defaultPriceList()?.id
        val fromList = listId?.let { listPrice(it, productId) } ?: 0.0
        if (fromList > 0) return Money.round2(fromList * f)
        if (f > 1.0) {
            // **سعر المستوى اللي معامله هو ده بالظبط** — كرتونة/شدة/باكت. المستوى اللي
            // معامله مش مطابق ما ياخدش سعره (ده كان بيدّي سعر الكرتونة لأي معامل أكبر من ١).
            val level = units(productId).firstOrNull { Math.abs(it.factor - f) < 0.0001 }
            if (level != null && level.price > 0.0) return Money.round2(level.price)
        }
        val base = suggestedPrice(partyId, productId) ?: return null
        return Money.round2(base * f)
    }

    // ---------------------------------------------------------------- عروض الكميات

    /** عرض كمية واحد: «من كمية» + نوعه (`percent`/`amount`/`bonus`) + قيمته. */
    data class QtyOffer(val minQty: Double, val kind: String, val value: Double)

    /** عروض الصنف مرتبة — من الجدول المشتق من صف الصنف. */
    fun qtyOffers(productId: String): List<QtyOffer> = sql.query(
        "SELECT min_qty, kind, value FROM product_qty_offers WHERE product_id = ? ORDER BY min_qty, kind",
        listOf(productId),
    ).map {
        QtyOffer((it[0] as? Number)?.toDouble() ?: 0.0, it[1] as? String ?: "", (it[2] as? Number)?.toDouble() ?: 0.0)
    }

    /**
     * **العرض اللي بيتطبق على سطر بيع**: الكمية الأساسية (بالوحدة الصغرى) وإجمالي السطر بعد شريحة
     * السعر. بيرجع `null` لو مفيش عرض مطابق. واحد بس بيرجع — الأقوى للمستخدم.
     */
    fun offerFor(productId: String, qty: Double, factor: Double, price: Double): QtyOffers.Applied? {
        val f = if (factor > 1.0) factor else 1.0
        val base = qty * f
        val gross = Money.round2(qty * price)
        if (base <= 0.0 || gross <= 0.0) return null
        val list = qtyOffers(productId).map { QtyOffers.Offer(it.minQty, it.kind, it.value) }
        val best = QtyOffers.best(list, base, gross, Money.round2(price / f)) ?: return null
        return QtyOffers.applied(best, base, gross, Money.round2(price / f))
    }

    // ---------------------------------------------------------------- عروض الكميات (شرائح سعرية)

    /** شريحة سعرية واحدة: «من كمية» (بالوحدة الصغرى) + السعر. */
    data class QtyTier(val minQty: Double, val price: Double)

    /** شرائح الصنف مرتبة بالكمية — من الجدول المشتق من صف الصنف. */
    fun qtyTiers(productId: String): List<QtyTier> = sql.query(
        "SELECT min_qty, price FROM product_qty_tiers WHERE product_id = ? ORDER BY min_qty",
        listOf(productId),
    ).map { QtyTier((it[0] as? Number)?.toDouble() ?: 0.0, (it[1] as? Number)?.toDouble() ?: 0.0) }

    /** سعر الشريحة المطبقة على كمية **بالوحدة الصغرى**. مفيش شريحة مطبقة يبقى `null` (السعر العادي). */
    fun tierPrice(productId: String, baseQty: Double): Double? =
        QtyTiers.priceFor(qtyTiers(productId).map { QtyTiers.Tier(it.minQty, it.price) }, baseQty)

    /**
     * **سعر سطر البيع من الشرائح**: الكمية بالوحدة المختارة × معاملها = الكمية الأساسية،
     * والشريحة بتحدد سعر الوحدة الصغرى، والسطر بياخد السعر × المعامل (المعامل جوّه السعر).
     */
    fun tierLinePrice(productId: String, qty: Double, factor: Double): Double? {
        val f = if (factor > 1.0) factor else 1.0
        return QtyTiers.linePrice(
            qtyTiers(productId).map { QtyTiers.Tier(it.minQty, it.price) },
            qty * f,
            f,
        )
    }

    /** **إضافة قايمة**: صف في الملف + الجدول. */
    fun savePriceList(name: String, isDefault: Boolean = false, id: String = java.util.UUID.randomUUID().toString()): String {
        val exists = sql.query("SELECT 1 FROM price_lists WHERE id = ? LIMIT 1", listOf(id)).isNotEmpty()
        if (exists) return id
        sql.transaction {
            if (isDefault) clearDefaultList()
            val obj = priceListJson(id, name, isDefault)
            appendRow("price_lists", obj)
            projectPriceList(obj, id)
            logAdd(id, "price_list", "إنشاء", "القايمة", null, name)
        }
        return id
    }

    /** **تعديل قايمة**: الاسم والافتراضية. */
    fun updatePriceList(id: String, name: String, isDefault: Boolean): Boolean {
        val old = sql.query("SELECT COALESCE(name,''), COALESCE(is_default,0) FROM price_lists WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull() ?: return false
        val oldName = old[0] as? String ?: ""
        val wasDefault = ((old[1] as? Number)?.toInt() ?: 0) != 0
        sql.transaction {
            if (isDefault) clearDefaultList()
            val obj = priceListJson(id, name, isDefault)
            val seq = chunkOf("price_lists", id)
            if (seq != null) rewriteRows("price_lists", { it.optString("id") == id }, listOf(obj), setOf(seq))
            else appendRow("price_lists", obj)
            projectPriceList(obj, id)
            if (oldName != name) logAdd(id, "price_list", "تعديل", "اسم القايمة", oldName, name)
            if (wasDefault != isDefault) logAdd(id, "price_list", "تعديل", "افتراضية", if (wasDefault) "أيوه" else "لأ", if (isDefault) "أيوه" else "لأ")
        }
        return true
    }

    /** **حذف قايمة**: بتتشال من الملف ومن الجدولين، وأسعارها معاها، والعميل اللي كان عليها يترجع لغيرها. */
    fun deletePriceList(id: String): Boolean {
        val exists = sql.query("SELECT 1 FROM price_lists WHERE id = ? LIMIT 1", listOf(id)).isNotEmpty()
        if (!exists) return false
        sql.transaction {
            val name = sql.query("SELECT COALESCE(name,'') FROM price_lists WHERE id = ? LIMIT 1", listOf(id))
                .firstOrNull()?.get(0) as? String ?: ""
            val seq = chunkOf("price_lists", id)
            if (seq != null) rewriteRows("price_lists", { it.optString("id") == id }, emptyList(), setOf(seq))
            sql.exec("DELETE FROM price_lists WHERE id = ?", listOf(id))
            rewriteRows("price_list_prices", { rowListId(it) == id }, emptyList(), null)
            sql.exec("DELETE FROM price_list_prices WHERE list_id = ?", listOf(id))
            // **صف الطرف في الملف بيتكتب كمان**: الجدول لوحده كان بيسيب رابط ميت بيرجع مع أول
            // استعادة، وبعدها سعر العميل ما بياخدش القايمة الافتراضية وبيتغيّر لوحده.
            val affected = sql.query("SELECT id, COALESCE(kind,'customer') FROM parties WHERE price_list_id = ?", listOf(id))
                .mapNotNull { r -> (r[0] as? String)?.let { it to (r[1] as? String ?: "customer") } }
            sql.exec("UPDATE parties SET price_list_id = NULL WHERE price_list_id = ?", listOf(id))
            for ((pid, kind) in affected) {
                val table = partyTable(kind)
                val seq = chunkOf(table, pid) ?: continue
                val row = readRow(table, pid) ?: continue
                row.put("price_list_id", JSONObject.NULL)
                rewriteRows(table, { it.optString("id") == pid }, listOf(row), setOf(seq))
            }
            logAdd(id, "price_list", "حذف", "القايمة", name, null)
        }
        return true
    }

    /** **سعر صنف في قايمة**: بيتكتب مرة واحدة لكل (قايمة، صنف) في الملف والجدول. */
    fun setListPrice(listId: String, productId: String, price: Double): Boolean {
        val exists = sql.query("SELECT 1 FROM price_lists WHERE id = ? LIMIT 1", listOf(listId)).isNotEmpty()
        if (!exists) return false
        val clean = Money.round2(price)
        val old = listPrice(listId, productId)
        sql.transaction {
            val obj = JSONObject().apply {
                put("id", "plp-" + listId + "-" + productId)
                put("price_list_id", listId)
                put("product_id", productId)
                put("price", clean)
                put("source", "native")
            }
            // الصف القديم بيتشال من كل تشنكات الجدول قبل ما الجديد يتكتب.
            rewriteRows("price_list_prices", { rowListId(it) == listId && (str(it, "product_id") ?: "") == productId }, emptyList(), null)
            appendRow("price_list_prices", obj)
            projectListPrice(obj)
            if (old != clean) {
                val productName = sql.query("SELECT COALESCE(name,'') FROM products WHERE id = ? LIMIT 1", listOf(productId))
                    .firstOrNull()?.get(0) as? String ?: ""
                logAdd(
                    listId, "price_list", "تعديل", "سعر " + productName,
                    old?.let { fmtNum(it) }, fmtNum(clean),
                )
            }
        }
        return true
    }

    /** **ربط العميل بقايمة**: العمود في الجدول + الصف في الملف. */
    fun setPartyPriceList(partyId: String, listId: String?): Boolean {
        val kind = sql.query("SELECT kind FROM parties WHERE id = ? LIMIT 1", listOf(partyId))
            .firstOrNull()?.get(0) as? String ?: return false
        sql.transaction {
            sql.exec("UPDATE parties SET price_list_id = ? WHERE id = ?", listOf(listId, partyId))
            val table = partyTable(kind)
            val seq = chunkOf(table, partyId)
            if (seq != null) {
                val row = readRow(table, partyId)
                if (row != null) {
                    row.put("price_list_id", listId ?: JSONObject.NULL)
                    rewriteRows(table, { it.optString("id") == partyId }, listOf(row), setOf(seq))
                }
            }
        }
        return true
    }

    private fun priceListJson(id: String, name: String, isDefault: Boolean): JSONObject = JSONObject().apply {
        put("id", id)
        put("name", name)
        put("is_default", isDefault)
        put("created_ms", System.currentTimeMillis())
        put("source", "native")
    }

    private fun clearDefaultList() {
        for (r in sql.query("SELECT id FROM price_lists WHERE COALESCE(is_default,0) = 1", emptyList<String>())) {
            val id = r[0] as? String ?: continue
            val name = sql.query("SELECT COALESCE(name,'') FROM price_lists WHERE id = ? LIMIT 1", listOf(id))
                .firstOrNull()?.get(0) as? String ?: ""
            val obj = priceListJson(id, name, false)
            val seq = chunkOf("price_lists", id)
            if (seq != null) rewriteRows("price_lists", { it.optString("id") == id }, listOf(obj), setOf(seq))
            projectPriceList(obj, id)
        }
    }

    /** قايمة الصف في تشنكات `price_list_prices` — الملف بيسمّيها `price_list_id`. */
    private fun rowListId(row: JSONObject): String =
        (str(row, "price_list_id") ?: "").ifBlank { str(row, "list_id") ?: "" }

    /** صف واحد من تشنكات جدول، بمعرّفه — للتعديل في مكانه. */
    private fun readRow(table: String, id: String): JSONObject? {
        for (r in sql.query("SELECT data FROM chunks WHERE tbl = ? ORDER BY seq", listOf(table))) {
            val bytes = r[0] as? ByteArray ?: continue
            val text = java.util.zip.GZIPInputStream(bytes.inputStream(), 1 shl 15)
                .reader(Charsets.UTF_8).readText()
            val arr = JSONArray("[" + text + "]")
            for (i in 0 until arr.length()) {
                val o = arr.getJSONObject(i)
                if (o.optString("id") == id) return o
            }
        }
        return null
    }

    // ---------------------------------------------------------------- مكان الطرف

    /**
     * **مكان الطرف** (١ يناير ٢٠٢٧): خط/طول بنفس أسماء `visits` (`lat`/`lon`).
     * بيكتب العمود **وصف الطرف في الملف** في نفس المعاملة — التصدير بياخد صفوف
     * الملف زي ما هي، فلو الصف ما اتغيّرش المكان بيضيع في النسخة الاحتياطية.
     */
    fun setPartyLocation(id: String, lat: Double?, lon: Double?) {
        // **صف الطرف في الملف** ممكن يكون تحت `customers` أو `suppliers` (زي ما جاي من
        // النسخة الاحتياطية) مش تحت `parties` — بنشوف التلاتة، والعمود بيتكتب مهما كان.
        var tbl: String? = null
        var row: JSONObject? = null
        for (t in listOf("parties", "customers", "suppliers")) {
            val r = readRow(t, id)
            if (r != null) { tbl = t; row = r; break }
        }
        val foundTable = tbl
        val foundRow = row
        sql.transaction {
            sql.exec("UPDATE parties SET lat = ?, lon = ? WHERE id = ?", listOf(lat, lon, id))
            if (foundTable != null && foundRow != null) {
                foundRow.put("lat", lat ?: JSONObject.NULL)
                foundRow.put("lon", lon ?: JSONObject.NULL)
                rewriteRows(foundTable, { it.optString("id") == id }, listOf(foundRow), null)
            }
        }
    }

    /** مكان الطرف المحفوظ — `null` يعني مفيش مكان (مش صفر). */
    fun partyLocation(id: String): Pair<Double, Double>? {
        val r = sql.query("SELECT lat, lon FROM parties WHERE id = ? LIMIT 1", listOf(id)).firstOrNull() ?: return null
        val lat = (r[0] as? Number)?.toDouble() ?: return null
        val lon = (r[1] as? Number)?.toDouble() ?: return null
        return lat to lon
    }

    /** رقم تليفون الطرف — للرسالة المجدولة. */
    fun partyPhone(partyId: String): String? =
        (sql.query("SELECT phone FROM parties WHERE id = ? LIMIT 1", listOf(partyId))
            .firstOrNull()?.get(0) as? String)?.takeIf { it.isNotBlank() }

    // ---------------------------------------------------------------- رسائل واتساب مجدولة

    /** رسالة مجدولة لطرف: النص والوقت والحالة. */
    data class ScheduledMessage(
        val id: String,
        val partyId: String?,
        val partyName: String,
        val phone: String,
        val body: String,
        val dueMs: Long,
        val status: String,
        val sentMs: Long?,
    ) {
        val isPending: Boolean get() = status == "pending"
    }

    /** **جدولة رسالة**: نص جاهز لطرف في وقت محدد. */
    fun scheduleMessage(
        partyId: String?,
        phone: String,
        body: String,
        dueMs: Long,
        id: String = java.util.UUID.randomUUID().toString(),
    ): String {
        require(phone.isNotBlank()) { "مفيش رقم للتذكير" }
        require(body.isNotBlank()) { "مفيش نص للرسالة" }
        val name = partyId?.let {
            sql.query("SELECT COALESCE(name,'') FROM parties WHERE id = ? LIMIT 1", listOf(it))
                .firstOrNull()?.get(0) as? String
        } ?: ""
        sql.exec(
            "INSERT OR REPLACE INTO scheduled_messages(id, party_id, party_name, phone, body, due_ms, due_iso, status, created_ms, sent_ms) " +
                "VALUES(?,?,?,?,?,?,?,?,?,?)",
            listOf(id, partyId, name ?: "", phone.trim(), body, dueMs, isoFromMs(dueMs), "pending", System.currentTimeMillis(), null),
        )
        logAdd(id, "message", "جدولة", "رسالة", null, name ?: phone)
        return id
    }

    /** الرسائل المستنية، الأقرب ميعادًا الأول. */
    fun pendingMessages(limit: Int = 200): List<ScheduledMessage> = sql.query(
        "SELECT id, party_id, COALESCE(party_name,''), COALESCE(phone,''), COALESCE(body,''), COALESCE(due_ms,0), " +
            "COALESCE(status,'pending'), sent_ms FROM scheduled_messages WHERE status = 'pending' ORDER BY due_ms ASC LIMIT ?",
        listOf(limit),
    ).map { row(it) }

    /** اللي ميعاده جه (أو عدّى) — ده اللي البرنامج بينبّه عليه. */
    fun dueMessages(nowMs: Long = System.currentTimeMillis(), limit: Int = 50): List<ScheduledMessage> = sql.query(
        "SELECT id, party_id, COALESCE(party_name,''), COALESCE(phone,''), COALESCE(body,''), COALESCE(due_ms,0), " +
            "COALESCE(status,'pending'), sent_ms FROM scheduled_messages WHERE status = 'pending' AND due_ms <= ? " +
            "ORDER BY due_ms ASC LIMIT ?",
        listOf(nowMs, limit),
    ).map { row(it) }

    /** كل الرسائل (للعرض في الشاشة). */
    fun allMessages(limit: Int = 200): List<ScheduledMessage> = sql.query(
        "SELECT id, party_id, COALESCE(party_name,''), COALESCE(phone,''), COALESCE(body,''), COALESCE(due_ms,0), " +
            "COALESCE(status,'pending'), sent_ms FROM scheduled_messages ORDER BY due_ms DESC LIMIT ?",
        listOf(limit),
    ).map { row(it) }

    /** اتفتحت في واتساب: بتتقفل ومش هتتنبّه تاني. */
    fun markMessageOpened(id: String, atMs: Long = System.currentTimeMillis()): Boolean {
        sql.exec("UPDATE scheduled_messages SET status = 'opened', sent_ms = ? WHERE id = ?", listOf(atMs, id))
        return true
    }

    fun cancelMessage(id: String): Boolean {
        sql.exec("UPDATE scheduled_messages SET status = 'canceled' WHERE id = ?", listOf(id))
        return true
    }

    fun deleteMessage(id: String): Boolean {
        sql.exec("DELETE FROM scheduled_messages WHERE id = ?", listOf(id))
        return true
    }

    /** أقرب ميعاد مستني — للتنبيه اللي بعده. */
    fun nextMessageDueMs(afterMs: Long? = null): Long? {
        // **`afterMs` = آخر ميعاد اتنبّه عليه خلاص**: من غيره الرسالة اللي ميعادها عدّى تفضل
        // أقرب ميعاد، فالمنبّه يرجع لنفسها كل ثانية طول ما هي مستنية (حلقة منبّهات: بطارية،
        // وإشعار بيتعاد بلا نهاية). ملاحظة: `AndroidSql` بيحوّل أي وسيط null لنص "null"،
        // فمينفعش نكتب الفلتر كباراميتر واحد nullable — هنا نسختين من الاستعلام.
        val rows = if (afterMs == null) {
            sql.query("SELECT MIN(due_ms) FROM scheduled_messages WHERE status = 'pending'", emptyList<String>())
        } else {
            sql.query(
                "SELECT MIN(due_ms) FROM scheduled_messages WHERE status = 'pending' AND due_ms > ?",
                listOf(afterMs),
            )
        }
        return (rows.firstOrNull()?.get(0) as? Number)?.toLong()
    }

    private fun row(r: List<Any?>) = ScheduledMessage(
        id = r[0] as? String ?: "",
        partyId = r[1] as? String,
        partyName = r[2] as? String ?: "",
        phone = r[3] as? String ?: "",
        body = r[4] as? String ?: "",
        dueMs = (r[5] as? Number)?.toLong() ?: 0L,
        status = r[6] as? String ?: "pending",
        sentMs = (r[7] as? Number)?.toLong(),
    )

    private fun isoFromMs(ms: Long): String =
        java.time.Instant.ofEpochMilli(ms).toString()

    // ---------------------------------------------------------------- سجل الحركة

    data class LogEntry(
        val atIso: String,
        val action: String,
        val field: String,
        val oldValue: String?,
        val newValue: String?,
        val who: String,
    )

    /** **سطر سجل الاستيراد**: مستند واحد جه من ملف نسخة احتياطية — `action = "مستورد"`. */
    /** **سطر ملخّص واحد للاستيراد**: كام فاتورة وكام سند وإمتى — بدل سطر لكل مستند. */
    private fun logImportSummary(invoices: Int, payments: Int, startedMs: Long) {
        sql.exec(
            "INSERT INTO activity_log(id, doc_id, doc_type, action, field, old_value, new_value, at_iso, at_ms, who)" +
                " VALUES(?,?,?,?,?,?,?,?,?,?)",
            listOf(
                "import-" + startedMs, null, "import", IMPORT_SUMMARY_ACTION, null, null,
                "$invoices فاتورة و$payments سند", nowIso(), startedMs, IMPORT_WHO,
            ),
        )
    }

    /**
     * **تنضيف سطور الاستيراد القديمة مرة واحدة** (مراجعة ١ يناير): الأجهزة اللي استوردت
     * بالكود القديم عندها سطر لكل مستند (مئات الآلاف)، وهي أكبر حاجة في النسخة الاحتياطية.
     * بيمسح `IMPORT_ACTION` بس — **سطر الملخّص (`IMPORT_SUMMARY_ACTION`) بيفضل**، وهو اللي
     * بيبقى في النسخة بعد كده.
     */
    private fun pruneImportLog() {
        if (meta("import_log_pruned") == "1") return
        try {
            sql.exec("DELETE FROM activity_log WHERE action = ?", listOf(IMPORT_ACTION))
            putMeta("import_log_pruned", "1")
        } catch (ignored: Throwable) {
        }
    }

    /**
     * **مين عمل الحركة** (عيب ٢٤): اسم العضو اللي ماسك الجهاز، مش «محلي» ثابتة.
     *
     * قبل كده كل صف في السجل كان مكتوب عليه «محلي»، ففلتر «مين: الكل» في شاشة السجل كان
     * بيقرا `SELECT DISTINCT who` ويلاقي قيمة واحدة — يعني فلتر شكله شغال ومستحيل يفلتر حاجة.
     * «محلي» بقت fallback بس لما مفيش عضو مسجّل على الجهاز (جهاز صاحب الحساب لوحده).
     */
    fun activityWho(): String {
        val id = currentUserId?.trim().orEmpty()
        if (id.isEmpty()) return "محلي"
        val name = try {
            sql.query("SELECT COALESCE(name,'') FROM members WHERE id = ? LIMIT 1", listOf(id))
                .firstOrNull()?.get(0) as? String
        } catch (e: Throwable) {
            null
        }
        return name?.trim()?.takeIf { it.isNotBlank() } ?: "محلي"
    }

    private fun logAdd(docId: String, docType: String, action: String, field: String, oldV: String?, newV: String?) {
        sql.exec(
            "INSERT INTO activity_log(id, doc_id, doc_type, action, field, old_value, new_value, at_iso, at_ms, who) VALUES(?,?,?,?,?,?,?,?,?,?)",
            listOf(
                java.util.UUID.randomUUID().toString(), docId, docType, action, field, oldV, newV,
                nowIso(), System.currentTimeMillis(), activityWho(),
            ),
        )
    }

    /** **سجل مستند واحد**: الأحدث الأول، وكل صف حقل واحد اتغيّر. */
    fun logFor(docId: String): List<LogEntry> = sql.query(
        "SELECT COALESCE(at_iso,''), COALESCE(action,''), COALESCE(field,''), old_value, new_value, COALESCE(who,'') " +
            "FROM activity_log WHERE doc_id = ? ORDER BY at_ms DESC, id DESC LIMIT 200",
        listOf(docId),
    ).map {
        LogEntry(
            atIso = it[0] as? String ?: "",
            action = it[1] as? String ?: "",
            field = it[2] as? String ?: "",
            oldValue = it[3] as? String,
            newValue = it[4] as? String,
            who = it[5] as? String ?: "",
        )
    }

    /** صف في **السجل العام** (#183): مين عمل إيه على أنهي مستند وامتى. */
    data class LogRow(
        val docId: String,
        val docType: String,
        val action: String,
        val field: String,
        val oldValue: String?,
        val newValue: String?,
        val atIso: String,
        val who: String,
    )

    /**
     * **السجل العام بفلاتر** (#183): الأحدث الأول. النوع والفترة والشخص اختياريين — الفاضي معناه
     * «الكل». قراءة بس: ما بتحسبش ولا بتغيّر أي رقم.
     */
    fun logPage(
        offset: Int,
        limit: Int,
        docType: String? = null,
        fromMs: Long? = null,
        toMs: Long? = null,
        who: String? = null,
    ): List<LogRow> {
        val where = ArrayList<String>()
        val args = ArrayList<Any?>()
        if (!docType.isNullOrBlank()) {
            where.add("doc_type = ?")
            args.add(docType)
        }
        if (fromMs != null) {
            where.add("COALESCE(at_ms,0) >= ?")
            args.add(fromMs)
        }
        if (toMs != null) {
            where.add("COALESCE(at_ms,0) <= ?")
            args.add(toMs)
        }
        if (!who.isNullOrBlank()) {
            where.add("who = ?")
            args.add(who)
        }
        val clause = if (where.isEmpty()) "1=1" else where.joinToString(" AND ")
        args.add(limit)
        args.add(offset)
        return sql.query(
            "SELECT COALESCE(doc_id,''), COALESCE(doc_type,''), COALESCE(action,''), COALESCE(field,''), " +
                "old_value, new_value, COALESCE(at_iso,''), COALESCE(who,'') FROM activity_log " +
                "WHERE " + clause + " ORDER BY at_ms DESC, id DESC LIMIT ? OFFSET ?",
            args,
        ).map {
            LogRow(
                docId = it[0] as? String ?: "",
                docType = it[1] as? String ?: "",
                action = it[2] as? String ?: "",
                field = it[3] as? String ?: "",
                oldValue = it[4] as? String,
                newValue = it[5] as? String,
                atIso = it[6] as? String ?: "",
                who = it[7] as? String ?: "",
            )
        }
    }

    /** الأسماء اللي كتبت في السجل — لقايمة فلتر «مين». */
    fun logWho(): List<String> = sql.query(
        "SELECT DISTINCT who FROM activity_log WHERE COALESCE(who,'') <> '' ORDER BY who",
        emptyList<String>(),
    ).mapNotNull { it[0] as? String }

    fun countLog(): Int =
        (sql.query("SELECT COUNT(*) FROM activity_log", emptyList<String>()).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0

    /** بيقارن صف الفاتورة قبل وبعد ويكتب اللي اتغيّر بس. */
    private fun logInvoiceChanges(id: String, before: Map<String, String>, after: Map<String, String>) {
        val fields = listOf(
            "total" to "الإجمالي", "discount" to "الخصم", "paid" to "المدفوع",
            "refund_cash" to "كاش رجع", "party_name" to "الطرف", "notes" to "ملاحظات",
            "type" to "النوع",
        )
        var changed = 0
        for ((key, label) in fields) {
            val a = before[key] ?: ""
            val b = after[key] ?: ""
            if (a != b) {
                logAdd(id, "invoice", "تعديل", label, a.ifBlank { null }, b.ifBlank { null })
                changed++
            }
        }
        if (changed == 0) logAdd(id, "invoice", "تعديل", "حفظ من غير تغيير في الحقول المحسوبة", null, null)
    }

    /** **سجل السند**: بيقارن صف السند قبل وبعد ويكتب اللي اتغيّر بس. */
    private fun voucherSnapshot(id: String): Map<String, String> =
        sql.query(
            "SELECT COALESCE(number,''), COALESCE(amount,0), COALESCE(direction,''), COALESCE(method,''), " +
                "COALESCE(invoice_id,''), COALESCE(party_key,'') FROM payments WHERE id = ? LIMIT 1",
            listOf(id),
        ).firstOrNull()?.let {
            mapOf(
                "number" to (it[0] as? String ?: ""),
                "amount" to fmtNum(it[1]),
                "direction" to (it[2] as? String ?: ""),
                "method" to (it[3] as? String ?: ""),
                "invoice_id" to (it[4] as? String ?: ""),
                "party_key" to (it[5] as? String ?: ""),
            )
        } ?: emptyMap()

    private fun logVoucherChanges(id: String, before: Map<String, String>, after: Map<String, String>) {
        val fields = listOf(
            "amount" to "المبلغ", "direction" to "الاتجاه", "method" to "طريقة الدفع",
            "invoice_id" to "الفاتورة المرتبطة", "party_key" to "الطرف",
        )
        var changed = 0
        for ((key, label) in fields) {
            val a = before[key] ?: ""
            val b = after[key] ?: ""
            if (a != b) {
                logAdd(id, "voucher", "تعديل", label, a.ifBlank { null }, b.ifBlank { null })
                changed++
            }
        }
        if (changed == 0) logAdd(id, "voucher", "تعديل", "حفظ من غير تغيير", null, null)
    }

    /** **سجل الصنف**: الاسم والسعر والتكلفة والكمية والوحدات — اللي بيتغيّر بس. */
    private fun itemSnapshot(id: String): Map<String, String> =
        sql.query(
            "SELECT COALESCE(name,''), COALESCE(code,''), sale_price, cost_price, qty, min_qty, " +
                "COALESCE(unit,''), unit2_price, unit2_factor, COALESCE(unit2_name,''), " +
                "COALESCE(unit3_name,''), unit3_factor, unit3_price, " +
                "COALESCE(unit4_name,''), unit4_factor, unit4_price, " +
                "COALESCE(barcode,'') FROM products WHERE id = ? LIMIT 1",
            listOf(id),
        ).firstOrNull()?.let {
            mapOf(
                "name" to (it[0] as? String ?: ""),
                "code" to (it[1] as? String ?: ""),
                "sale_price" to fmtNum(it[2]),
                "cost_price" to fmtNum(it[3]),
                "qty" to fmtNum(it[4]),
                "min_qty" to fmtNum(it[5]),
                "unit" to (it[6] as? String ?: ""),
                "unit2_price" to fmtNum(it[7]),
                "unit2_factor" to fmtNum(it[8]),
                "unit2_name" to (it[9] as? String ?: ""),
                "unit3_name" to (it[10] as? String ?: ""),
                "unit3_factor" to fmtNum(it[11]),
                "unit3_price" to fmtNum(it[12]),
                "unit4_name" to (it[13] as? String ?: ""),
                "unit4_factor" to fmtNum(it[14]),
                "unit4_price" to fmtNum(it[15]),
                "barcode" to (it[16] as? String ?: ""),
            )
        } ?: emptyMap()

    private fun logItemChanges(id: String, before: Map<String, String>, after: Map<String, String>) {
        val fields = listOf(
            "name" to "الاسم", "code" to "الكود", "barcode" to "الباركود", "sale_price" to "سعر البيع",
            "cost_price" to "سعر التكلفة", "qty" to "الكمية المخزّنة", "min_qty" to "حد الطلب",
            "unit" to "الوحدة", "unit2_price" to "سعر الوحدة الكبيرة", "unit2_factor" to "معامل الوحدة الكبيرة",
            "unit2_name" to "اسم الوحدة الكبيرة",
            "unit3_name" to "اسم الوحدة التالتة", "unit3_factor" to "معامل الوحدة التالتة",
            "unit3_price" to "سعر الوحدة التالتة",
            "unit4_name" to "اسم الوحدة الرابعة", "unit4_factor" to "معامل الوحدة الرابعة",
            "unit4_price" to "سعر الوحدة الرابعة",
        )
        var changed = 0
        for ((key, label) in fields) {
            val a = before[key] ?: ""
            val b = after[key] ?: ""
            if (a != b) {
                logAdd(id, "item", "تعديل", label, a.ifBlank { null }, b.ifBlank { null })
                changed++
            }
        }
        if (changed == 0) logAdd(id, "item", "تعديل", "حفظ من غير تغيير", null, null)
    }

    private fun fmtNum(v: Any?): String {
        val d = (v as? Number)?.toDouble() ?: return ""
        return String.format(java.util.Locale.US, "%.2f", Money.round2(d))
    }

    private fun invoiceSnapshot(id: String): Map<String, String> {
        val row = sql.query(
            "SELECT COALESCE(total,0), COALESCE(discount,0), COALESCE(paid,0), COALESCE(refund_cash,0), " +
                "COALESCE(party_name,''), COALESCE(notes,''), COALESCE(type,'') FROM invoices WHERE id = ? LIMIT 1",
            listOf(id),
        ).firstOrNull() ?: return emptyMap()
        return mapOf(
            "total" to fmtNum(row[0]), "discount" to fmtNum(row[1]), "paid" to fmtNum(row[2]),
            "refund_cash" to fmtNum(row[3]), "party_name" to (row[4] as? String ?: ""),
            "notes" to (row[5] as? String ?: ""), "type" to (row[6] as? String ?: ""),
        )
    }

    // ---------------------------------------------------------------- صلاحية الصنف

    data class ExpiringLine(
        val productName: String,
        val unit: String,
        val qty: Double,
        val expiry: String,
        /** سالب = عدّى، صفر = بينتهي النهاردة. */
        val daysLeft: Int,
        val supplier: String?,
        val invoiceId: String,
    )

    /** فرق الأيام بالتقويم — من `Expiry` (مكان واحد للرياضة والكلام). */
    fun daysBetween(from: String, to: String): Int = Expiry.daysBetween(from, to)

    fun expiryLabel(daysLeft: Int): String = Expiry.label(daysLeft)

    /**
     * **قرب ينتهي**: تشغيلات الشرا اللي لها تاريخ انتهاء، بالكمية اللي لسه فيها بعد البيع، الأقرب الأول.
     * البند اللي مالوش تاريخ **ما بيدخلش** — ما بنخترعش تاريخ.
     */
    fun expiringLines(days: Int = 30, today: String = cairoDay(java.time.Instant.now().toString())): List<ExpiringLine> =
        Expiry.report(Expiry.load(sql), today, listOf(days)).rows.map {
            ExpiringLine(
                productName = it.productName,
                unit = it.unit ?: "",
                qty = it.left,
                expiry = it.expiry,
                daysLeft = it.daysLeft,
                supplier = it.supplier,
                invoiceId = it.purchaseInvoiceId,
            )
        }

    /** **تقرير الصلاحيات** بشرائحه (منتهي · ٣٠ · ٦٠ · ٩٠) — نفس مصدر `expiringLines` بالحرف. */
    fun expiryReport(
        today: String = cairoDay(Instant.now().toString()),
        days: List<Int> = Expiry.DEFAULT_BUCKETS,
    ): Expiry.Report = Expiry.reportFrom(sql, today, days)

    /** سطر ربح صنف: **بنفس طريقة الويب** — نصيب السطر من خصم الفاتورة جوّه الربح. */
    data class ItemProfitRow(
        val productId: String,
        val name: String,
        val qty: Double,
        val sales: Double,
        val cost: Double,
        val profit: Double,
    )

    data class ItemProfitReport(
        val rows: List<ItemProfitRow>,
        val profitTotal: Double,
        /** بنود من غير تكلفة مسجّلة: بتتعدّ وتتعرض لوحدها، مش بتتحسب ربح. */
        val uncostedLines: Int,
        val uncostedSales: Double,
    )

    /**
     * **ربح الأصناف بمنطق الويب بالحرف** (`documentProfit` في accounting.ts):
     * ربح السطر = (إجمالي السطر - الكمية × التكلفة المسجّلة) + نصيبه من (الإضافات - خصم الفاتورة - الضريبة)،
     * والنصيب بنسبة إجمالي السطر لإجمالي بنود الفاتورة. البند اللي من غير تكلفة مسجّلة **ما بيتحسبش ربح**
     * وبيتعدّ في «من غير تكلفة».
     *
     * فرقان مقصودان عن `itemReport` (اللي بيعرض البيع والتكلفة الخام): ده بيدخل نصيب الخصم في الربح،
     * وبيستثني البنود غير المسعّرة، فالرقمين مش لازم يتساووا.
     */
    /**
     * **ربح الأصناف — تجميع في SQL** (نفس منطق `documentProfit` بالحرف، بس من غير ما البنود
     * تتسحب في الرام). كان بيسحب كل بنود الفترة ويعمل HashMap — عند مليون فاتورة ده ٥ مليون
     * بند في الرام و٨١٨ مللي.
     *
     * الخطوات: (١) صفحة صفحة على فواتير الفترة، ولكل فاتورة بنحسب نصيبها من
     * (الإضافات - الخصم - الضريبة) ومجموع بنودها، وبنكتبهم في جدول مؤقت.
     * (٢) استعلام واحد بيجمّع على مستوى الصنف. الذاكرة محدودة بعدد الأصناف، مش بعدد البنود.
     */
    /**
     * **عدد الفواتير اللي بنودها مش مطابقة لإجماليها** — للتحذير في التقارير اللي بتقرا البنود.
     * الرقم ده حقيقة في بيانات العميل (جاية من البرنامج القديم)، مش خطأ حساب.
     */
    /**
     * **فواتير شراء بنودها أقل من إجماليها** — الرصيد بيتحسب من البنود، فالمخزون الحقيقي
     * ممكن يكون أكتر من المعروض. الرقم ده بيظهر في شاشة الصنف كتحذير.
     */
    fun purchasesWithFewerLinesThanTotal(): Int = (sql.query(
        """SELECT COUNT(*) FROM invoices
           WHERE COALESCE(kept,1) = 1 AND type = 'purchase' AND COALESCE(lines_count,0) > 0
             AND COALESCE(lines_sum,0) < COALESCE(total,0) - 0.011""",
    ).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0

    fun invoicesWithLineMismatch(): Int = (sql.query(
        """SELECT COUNT(*) FROM invoices
           WHERE COALESCE(kept,1) = 1 AND COALESCE(lines_count,0) > 0
             AND ABS(COALESCE(total,0) - (COALESCE(lines_sum,0) - COALESCE(discount,0)
                 + COALESCE(tax_amount,0) + COALESCE(extra_charges,0))) > 0.011""",
    ).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0

    fun itemProfitReport(fromDay: String, toDay: String, limit: Int = 200): ItemProfitReport {
        sql.exec("CREATE TEMP TABLE IF NOT EXISTS adj (invoice_id TEXT PRIMARY KEY, adjust REAL, lines_total REAL, sign REAL)")
        sql.exec("DELETE FROM temp.adj")
        // **استعلام واحد**: لكل فاتورة في الفترة، نصيبها من (الإضافات - الخصم) ومجموع بنودها
        // (محسوب مسبقًا في `lines_sum`) وإشارتها. المرتجع بياخد نصيبه من خصم أصله لو الأصل
        // في نفس الفترة — نفس شرط الحساب القديم بالحرف.
        sql.exec(
            """INSERT INTO temp.adj(invoice_id, adjust, lines_total, sign)
               SELECT i.id,
                      CASE WHEN i.type = 'sale_return'
                           THEN (CASE WHEN COALESCE(o.discount,0) > 0
                                       AND COALESCE(o.lines_sum, (SELECT SUM(t2.total) FROM invoice_items t2 WHERE t2.invoice_id = o.id), 0) > 0
                                      THEN ROUND(COALESCE(o.discount,0) * MIN(1.0,
                                           CASE WHEN i.lines_sum IS NULL THEN COALESCE((SELECT SUM(t3.total) FROM invoice_items t3 WHERE t3.invoice_id = i.id), 0) ELSE i.lines_sum END
                                           / COALESCE(o.lines_sum, (SELECT SUM(t4.total) FROM invoice_items t4 WHERE t4.invoice_id = o.id), 0)), 2)
                                      ELSE 0 END) - COALESCE(i.extra_charges,0)
                           ELSE COALESCE(i.extra_charges,0) - COALESCE(i.discount,0) END,
                      CASE WHEN i.lines_sum IS NULL
                           THEN COALESCE((SELECT SUM(t.total) FROM invoice_items t WHERE t.invoice_id = i.id), 0)
                           ELSE i.lines_sum END,
                      CASE WHEN i.type = 'sale_return' THEN -1.0 ELSE 1.0 END
               FROM invoices i
               LEFT JOIN invoices o ON o.id = i.ref_invoice_id AND COALESCE(o.kept,1) = 1
                    AND o.cairo_day >= ? AND o.cairo_day <= ?
                    AND o.type IN ('cash_sale','credit_sale','sale_return')
                    AND """ + companyClause("o") + """
               WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                 AND """ + companyClause("i") + """
                 AND i.type IN ('cash_sale','credit_sale','sale_return')""",
            listOf(fromDay, toDay, fromDay, toDay),
        )
        // **الضريبة**: جوه نص الإضافات، فبتتقرا من نص JSON — بس للفواتير اللي عليها إضافات
        // (قليلة)، مش لكل فاتورة. المرتجع بيشيلها (بيضيفها للحساب) والبيع بيخصمها.
        for (r in sql.query(
            """SELECT id, COALESCE(type,''), COALESCE(extra_charges_raw,''), COALESCE(tax_amount,0)
               FROM invoices
               WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
                 AND """ + companyClause() + """
                 AND type IN ('cash_sale','credit_sale','sale_return')
                 AND (COALESCE(tax_amount,0) <> 0
                      OR (COALESCE(extra_charges,0) <> 0 AND LENGTH(COALESCE(extra_charges_raw,'')) > 0))""",
            listOf(fromDay, toDay),
        )) {
            // **العمود الأول** (`tax_amount`) وبعده سطور الإضافات للفواتير القديمة.
            val tax = taxOfDocument((r[3] as? Number)?.toDouble(), r[2] as? String)
            if (tax == 0.0) continue
            val isReturn = (r[1] as? String) == "sale_return"
            sql.exec(
                "UPDATE temp.adj SET adjust = adjust + ? WHERE invoice_id = ?",
                listOf(if (isReturn) tax else -tax, r[0] as String),
            )
        }

        val costed = "COALESCE(t.unit_cost,0) > 0"
        val agg = sql.query(
            """SELECT COALESCE(t.product_id,'') AS pid,
                      MAX(COALESCE(t.product_name,'')) AS pname,
                      SUM(CASE WHEN $costed THEN a.sign * t.qty * COALESCE(t.unit_factor,1) ELSE 0 END) AS qty,
                      SUM(CASE WHEN $costed THEN a.sign * t.total ELSE 0 END) AS sales,
                      SUM(CASE WHEN $costed THEN a.sign * t.qty * t.unit_cost ELSE 0 END) AS cost,
                      SUM(CASE WHEN $costed THEN a.sign * (t.total - t.qty * t.unit_cost)
                               + CASE WHEN a.lines_total > 0 THEN a.adjust * t.total / a.lines_total ELSE 0 END
                          ELSE 0 END) AS profit,
                      SUM(CASE WHEN $costed THEN 1 ELSE 0 END) AS costed_lines,
                      SUM(CASE WHEN $costed THEN 0 ELSE 1 END) AS uncosted_lines,
                      SUM(CASE WHEN $costed THEN 0 ELSE a.sign * t.total END) AS uncosted_sales
               FROM temp.adj a
               CROSS JOIN invoice_items t
               WHERE t.invoice_id = a.invoice_id
               GROUP BY COALESCE(t.product_id,'')
               ORDER BY profit DESC""",
        )
        var profitTotal = 0.0
        var uncostedLines = 0
        var uncostedSales = 0.0
        val rows = ArrayList<ItemProfitRow>(agg.size)
        for (r in agg) {
            val profit = (r[5] as? Number)?.toDouble() ?: 0.0
            // **الإجمالي بيتجمع من الأرقام المقرّبة اللي بتتعرض** (١ يناير ٢٠٢٧): قبل كده كان
            // بيتجمع خام والمجموع المعروض بيتقرّب، فمجموع الصفوف كان بيختلف عن الإجمالي بـ٧ قروش.
            profitTotal += Money.round2(profit)
            uncostedLines += (r[7] as? Number)?.toInt() ?: 0
            uncostedSales += (r[8] as? Number)?.toDouble() ?: 0.0
            // صنف كل بنوده من غير تكلفة مالوش سطر في التقرير (زي الحساب القديم بالحرف).
            if (((r[6] as? Number)?.toInt() ?: 0) > 0 && rows.size < limit) {
                rows.add(
                    ItemProfitRow(
                        productId = r[0] as String,
                        name = r[1] as? String ?: "",
                        qty = Money.round2((r[2] as? Number)?.toDouble() ?: 0.0),
                        sales = Money.round2((r[3] as? Number)?.toDouble() ?: 0.0),
                        cost = Money.round2((r[4] as? Number)?.toDouble() ?: 0.0),
                        profit = Money.round2(profit),
                    ),
                )
            }
        }
        return ItemProfitReport(rows, Money.round2(profitTotal), uncostedLines, Money.round2(uncostedSales))
    }

    fun itemProfitReportInMemory(fromDay: String, toDay: String, limit: Int = 200): ItemProfitReport {
        val heads = sql.query(
            """SELECT id, type, COALESCE(discount,0), COALESCE(extra_charges,0),
                      COALESCE(extra_charges_raw,''), COALESCE(ref_invoice_id,''),
                      COALESCE(tax_amount,0)
               FROM invoices
               WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
                 AND type IN ('cash_sale','credit_sale','sale_return')""",
            listOf(fromDay, toDay),
        ).associate { row ->
            val id = row[0] as String
            id to ProfitHead(
                type = row[1] as? String ?: "",
                discount = (row[2] as? Number)?.toDouble() ?: 0.0,
                extras = (row[3] as? Number)?.toDouble() ?: 0.0,
                extrasRaw = row[4] as? String ?: "",
                refId = row[5] as? String ?: "",
                taxAmount = (row[6] as? Number)?.toDouble() ?: 0.0,
            )
        }
        if (heads.isEmpty()) return ItemProfitReport(emptyList(), 0.0, 0, 0.0)

        val lines = HashMap<String, MutableList<ProfitLine>>()
        sql.query(
            """SELECT t.invoice_id, COALESCE(t.product_id,''), COALESCE(t.product_name,''),
                      COALESCE(t.qty,0), COALESCE(t.total,0), t.unit_cost, COALESCE(t.unit_factor,1)
               FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
               WHERE COALESCE(i.kept,1) = 1 AND i.cairo_day >= ? AND i.cairo_day <= ?
                 AND i.type IN ('cash_sale','credit_sale','sale_return')""",
            listOf(fromDay, toDay),
        ).forEach { row ->
            val invId = row[0] as String
            lines.getOrPut(invId) { ArrayList() }.add(
                ProfitLine(
                    productId = row[1] as? String ?: "",
                    name = row[2] as? String ?: "",
                    qty = (row[3] as? Number)?.toDouble() ?: 0.0,
                    total = (row[4] as? Number)?.toDouble() ?: 0.0,
                    unitCost = (row[5] as? Number)?.toDouble() ?: 0.0,
                    unitFactor = (row[6] as? Number)?.toDouble() ?: 1.0,
                )
            )
        }

        val byProduct = LinkedHashMap<String, ItemProfitRow>()
        var profitTotal = 0.0
        var uncostedLines = 0
        var uncostedSales = 0.0
        for ((invId, head) in heads) {
            val its = lines[invId] ?: continue
            val isReturn = head.type == "sale_return"
            val sign = if (isReturn) -1.0 else 1.0
            val value = its.sumOf { it.total }
            val tax = taxOfDocument(head.taxAmount, head.extrasRaw)
            val adjust = if (isReturn) {
                // المرتجع بيرجّع نصيبه من خصم الأصل، وبيشيل إضافته غير الضريبية.
                val orig = heads[head.refId]
                val origLines = lines[head.refId]
                val origValue = origLines?.sumOf { it.total } ?: 0.0
                var a = 0.0
                if (orig != null && orig.discount > 0 && origValue > 0) {
                    a = Money.round2(orig.discount * minOf(1.0, value / origValue))
                }
                a - (head.extras - tax)
            } else {
                head.extras - head.discount - tax
            }
            for (l in its) {
                val hasCost = l.unitCost > 0
                if (!hasCost) {
                    uncostedLines++
                    uncostedSales += sign * l.total
                    continue
                }
                val share = if (value > 0) adjust * l.total / value else 0.0
                // **التكلفة زي الويب: الكمية × التكلفة المسجّلة، من غير معامل الوحدة** — الويب
                // بيضرب في `unit_factor` في الكمية المعروضة بس، والتكلفة لأ.
                val profit = sign * (l.total - l.qty * l.unitCost) + share
                val prev = byProduct[l.productId]
                val qty = sign * l.qty * l.unitFactor
                val sales = sign * l.total
                val cost = sign * l.qty * l.unitCost
                byProduct[l.productId] = if (prev == null) {
                    ItemProfitRow(l.productId, l.name, qty, sales, cost, profit)
                } else {
                    prev.copy(
                        name = prev.name.ifBlank { l.name },
                        qty = prev.qty + qty,
                        sales = prev.sales + sales,
                        cost = prev.cost + cost,
                        profit = prev.profit + profit,
                    )
                }
                // **نفس تقريب الصف** عشان الإجمالي يساوي مجموع اللي بيتعرض بالقرش.
                profitTotal += Money.round2(profit)
            }
        }
        val rows = byProduct.values
            .sortedByDescending { it.profit }
            .take(limit)
            .map {
                it.copy(
                    qty = Money.round2(it.qty),
                    sales = Money.round2(it.sales),
                    cost = Money.round2(it.cost),
                    profit = Money.round2(it.profit),
                )
            }
        return ItemProfitReport(rows, Money.round2(profitTotal), uncostedLines, Money.round2(uncostedSales))
    }

    private data class ProfitHead(
        val type: String,
        val discount: Double,
        val extras: Double,
        val extrasRaw: String,
        val refId: String,
        /** **الضريبة المخزّنة على المستند** — العمود الأول، والإضافات fallback للقديم. */
        val taxAmount: Double = 0.0,
    )

    private data class ProfitLine(
        val productId: String,
        val name: String,
        val qty: Double,
        val total: Double,
        val unitCost: Double,
        val unitFactor: Double,
    )

    /** سطر تقرير عميل/مورد: مستندات وبيع وتحصيل في الفترة، **والرصيد الحيّ** من القاعدة. */
    data class PartyReportRow(
        val partyId: String,
        val name: String,
        val kind: String,
        val documents: Int,
        val sales: Double,
        val collected: Double,
        /** رصيد الطرف **النهاردة** — مش رصيد آخر مستند في الفترة. */
        val liveBalance: Double,
    )

    fun partyReport(fromDay: String, toDay: String, kind: String, limit: Int = 500): List<PartyReportRow> =
        sql.query(
            """SELECT p.id, p.name, p.kind,
                      COALESCE((SELECT COUNT(*) FROM invoices i
                                WHERE i.party_key = p.id AND COALESCE(i.kept,1) = 1
                                  AND i.cairo_day >= ? AND i.cairo_day <= ?), 0),
                      COALESCE((SELECT SUM(CASE WHEN i.type IN ('cash_sale','credit_sale') THEN i.total
                                                WHEN i.type = 'sale_return' THEN -i.total ELSE 0 END)
                                FROM invoices i WHERE i.party_key = p.id AND COALESCE(i.kept,1) = 1
                                  AND """ + companyClause("i") + """
                                  AND i.cairo_day >= ? AND i.cairo_day <= ?), 0),
                      -- **المحصّل بينزل بالكاش اللي رجع** (قاعدة الويب: الفاتورة هي المسار الوحيد)
                      COALESCE((SELECT SUM(-y.voucher_delta) FROM payments y
                                WHERE y.party_key = p.id AND y.id NOT LIKE 'refund-%'
                                  AND """ + companyClause("y") + """
                                  AND y.cairo_day >= ? AND y.cairo_day <= ?), 0)
                        - COALESCE((SELECT SUM(COALESCE(i.refund_cash,0)) FROM invoices i
                                WHERE i.party_key = p.id AND COALESCE(i.kept,1) = 1
                                  AND """ + companyClause("i") + """
                                  AND i.type IN ('sale_return','purchase_return')
                                  AND i.cairo_day >= ? AND i.cairo_day <= ?), 0),
                      COALESCE(p.balance, 0)
               FROM parties p WHERE p.kind = ? AND """ + companyClause("p") + """
               ORDER BY ABS(COALESCE(p.balance,0)) DESC LIMIT ?""",
            listOf(fromDay, toDay, fromDay, toDay, fromDay, toDay, fromDay, toDay, kind, limit),
        ).map {
            PartyReportRow(
                partyId = it[0] as String,
                name = it[1] as? String ?: "",
                kind = it[2] as? String ?: kind,
                documents = (it[3] as? Number)?.toInt() ?: 0,
                sales = Money.round2((it[4] as? Number)?.toDouble() ?: 0.0),
                collected = Money.round2((it[5] as? Number)?.toDouble() ?: 0.0),
                liveBalance = Money.round2((it[6] as? Number)?.toDouble() ?: 0.0),
            )
        }

    fun dailyTotals(fromDay: String, toDay: String, limit: Int = 31): List<DayRow> =
        sql.query(
            """SELECT cairo_day,
                 COALESCE(SUM(CASE WHEN type IN ('cash_sale','credit_sale') THEN total ELSE 0 END), 0),
                 COALESCE(SUM(CASE WHEN type = 'sale_return' THEN total ELSE 0 END), 0),
                 COUNT(*)
               FROM invoices
               WHERE COALESCE(kept,1) = 1 AND cairo_day >= ? AND cairo_day <= ?
                 AND """ + companyClause() + """
               GROUP BY cairo_day ORDER BY cairo_day DESC LIMIT ?""",
            listOf(fromDay, toDay, limit),
        ).map {
            val sales = (it[1] as? Number)?.toDouble() ?: 0.0
            val returns = (it[2] as? Number)?.toDouble() ?: 0.0
            DayRow(
                day = it[0] as? String ?: "",
                sales = Money.round2(sales),
                returns = Money.round2(returns),
                net = Money.round2(sales - returns),
                invoices = (it[3] as? Number)?.toInt() ?: 0,
            )
        }

    /** آخر يوم فيه حركة في القاعدة — عشان التقارير ما تفتحش على فترة فاضية. */
    fun lastActivityDay(): String? =
        sql.query("SELECT MAX(cairo_day) FROM invoices WHERE COALESCE(kept,1) = 1")
            .firstOrNull()?.get(0) as? String

    // ---------------------------------------------------------------- المخزون

    data class ItemRow(
        val id: String,
        val name: String,
        val code: String?,
        val altCode: String? = null,
        val unit: String?,
        val onHand: Double,
        val stored: Double,
        val minQty: Double,
        /** **الصنف موقوف؟** بيبان في القايمة «موقوف» وما بيتحطّش في قوايم البيع. */
        val stopped: Boolean = false,
        /** **قسم الصنف** — بيبان في القايمة وبيتفلتر بيه. */
        val category: String? = null,
    ) {
        /** «خلص» غير «وصل حد الطلب» — وصنف رصيده صفر وحد طلبه صفر مش «وصل حد الطلب». */
        val status: String
            get() = when {
                onHand <= 0.0 -> "خلص"
                minQty > 0.0 && onHand <= minQty -> "وصل حد الطلب"
                else -> ""
            }
    }

    /** الوحدة الكبيرة للصنف (كرتونة · شيكارة…) — الاسم والمعامل وسعرها لو متسجل. */
    data class BigUnit(val name: String, val factor: Double, val price: Double)

    /**
     * **مستوى وحدة** في سلسلة الكرتونة ← الشدة ← الباكت ← حبة.
     * `factor` = كام **وحدة صغرى** في المستوى ده (المعامل متراكم)، و`price` = 0 يعني المستوى مش مسعّر.
     */
    data class ProductUnit(val level: Int, val name: String, val factor: Double, val price: Double)

    /**
     * **كل مستويات الوحدة المتاحة للصنف** من الأصغر للأكبر؛ أول مستوى هو الوحدة الصغرى
     * (معامل ١). المستوى موجود لو له اسم ومعامله أكبر من ١ والمستوى اللي تحته موجود —
     * السلسلة ما تنفعش تكون مقطوعة (مفيش رابعة من غير تالتة).
     *
     * الصنف اللي عنده مستويين بس بيرجع مستويين، ومعامل المستوى التاني هو نفسه `unit2_factor`
     * — يعني البيانات القديمة بتشتغل بالحرف زي قبل كده.
     */
    fun units(productId: String): List<ProductUnit> {
        val r = sql.query(
            """SELECT COALESCE(unit,''), COALESCE(sale_price,0),
                      COALESCE(unit2_name,''), COALESCE(unit2_factor,0), COALESCE(unit2_price,0),
                      COALESCE(unit3_name,''), COALESCE(unit3_factor,0), COALESCE(unit3_price,0),
                      COALESCE(unit4_name,''), COALESCE(unit4_factor,0), COALESCE(unit4_price,0)
               FROM products WHERE id = ? LIMIT 1""",
            listOf(productId),
        ).firstOrNull() ?: return emptyList()
        val baseName = (r[0] as? String)?.trim().orEmpty().ifEmpty { "قطعة" }
        val out = ArrayList<ProductUnit>(4)
        out.add(ProductUnit(1, baseName, 1.0, (r[1] as? Number)?.toDouble() ?: 0.0))
        var factor = 1.0
        for (level in 2..4) {
            // المستوى التاني من العمودين ٢ و٣، والتالت من ٥، والرابع من ٨.
            val i = 3 * level - 4
            val name = (r[i] as? String)?.trim().orEmpty()
            val step = (r[i + 1] as? Number)?.toDouble() ?: 0.0
            val price = (r[i + 2] as? Number)?.toDouble() ?: 0.0
            // **السلسلة متواصلة**: مستوى بلا اسم أو بمعامل ≤ ١ بيقفل اللي بعده.
            if (name.isEmpty() || step <= 1.0) break
            factor *= step
            out.add(ProductUnit(level, name, factor, price))
        }
        return out
    }

    fun bigUnit(productId: String): BigUnit? =
        units(productId).firstOrNull { it.level == 2 }?.let { BigUnit(it.name, it.factor, it.price) }

    /** سعر بيع الصنف — بيتحط في سطر الفاتورة الجديدة كبداية، والمستخدم يعدّله. */
    fun salePrice(productId: String): Double =
        (sql.query("SELECT COALESCE(sale_price,0) FROM products WHERE id = ? LIMIT 1", listOf(productId))
            .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0

    /** تكلفة الصنف المسجّلة على كارت الصنف — للقطعة الواحدة. */
    fun costPrice(productId: String): Double =
        (sql.query("SELECT COALESCE(cost_price,0) FROM products WHERE id = ? LIMIT 1", listOf(productId))
            .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0

    /**
     * **آخر سعر شراء للصنف** — من بنود فواتير الشراء نفسها، مش من كارت الصنف.
     *
     * الترتيب اللي مينا طلبه: **نفس المورد الأول**، ولو مفيش يبقى آخر شراء من أي مورد —
     * والسطر لازم يقول مصدره: اسم المورد وتاريخ مستند الشراء.
     */
    data class PurchasePrice(
        /** السعر زي ما اتكتب على بند الشراء (سعر الوحدة اللي اشتريت بيها). */
        val price: Double,
        /** تكلفة القطعة الواحدة = السعر ÷ معامل الوحدة الكبيرة. */
        val unitCost: Double,
        val supplier: String?,
        val supplierId: String?,
        /** تاريخ مستند الشراء (ISO). */
        val date: String?,
        val number: String?,
    )

    fun lastPurchasePrice(productId: String, supplierId: String? = null): PurchasePrice? {
        val args = ArrayList<Any?>()
        args.add(productId)
        val bySupplier = if (!supplierId.isNullOrBlank()) {
            args.add(supplierId)
            " AND i.party_id = ?"
        } else ""
        val row = sql.query(
            """SELECT COALESCE(t.price,0), COALESCE(t.unit_factor,1), COALESCE(i.party_name,''),
                      i.party_id, COALESCE(i.created_at,''), COALESCE(i.number,'')
               FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
               WHERE t.product_id = ? AND i.type = 'purchase' AND COALESCE(i.kept,1) = 1
                 AND COALESCE(t.price,0) > 0$bySupplier
               -- **الأحدث بتاريخ الفاتورة** مش بوقت الحفظ (قرار مينا ١ يناير): سطر قديم بيتسجل
               -- النهاردة ما بيبقاش هو «آخر سعر شراء».
               ORDER BY COALESCE(NULLIF(i.created_at,''),'') DESC, COALESCE(i.created_ms,0) DESC, i.id DESC LIMIT 1""",
            args,
        ).firstOrNull() ?: return null
        val price = (row[0] as? Number)?.toDouble() ?: 0.0
        if (price <= 0) return null
        val factor = (row[1] as? Number)?.toDouble() ?: 1.0
        val f = if (factor > 1.0) factor else 1.0
        return PurchasePrice(
            price = Money.round2(price),
            unitCost = Money.round2(price / f),
            supplier = (row[2] as? String)?.ifBlank { null },
            supplierId = row[3] as? String,
            date = (row[4] as? String)?.ifBlank { null },
            number = (row[5] as? String)?.ifBlank { null },
        )
    }

    /**
     * **تكلفة البند اللي بتتحفظ مع الفاتورة** — قاعدة مينا: التكلفة بتتثبت وقت البيع، والصنف
     * اللي تكلفته صفر بتتكمل من كارت الصنف أو من آخر سعر شراء، والربح ما يطلعش ١٠٠٪ وهمي.
     *
     * - **شراء / مرتجع شراء**: التكلفة = السعر اللي اتدفع على السطر نفسه.
     * - **بيع / مرتجع بيع**: التكلفة المسجّلة على السطر ← كارت الصنف ← آخر سعر شراء (أي مورد).
     *
     * الوحدة الكبيرة بالمعامل: السعر على السطر للكرتونة، فالتكلفة كمان للكرتونة (تكلفة القطعة × المعامل)،
     * عشان `qty × unit_cost` يطلع بنفس وحدة `qty × price`.
     */
    fun lineUnitCost(type: String, productId: String?, unitFactor: Double, price: Double, explicit: Double?): Double {
        val f = if (unitFactor > 1.0) unitFactor else 1.0
        if (type == "purchase" || type == "purchase_return") {
            if (price > 0) return Money.round2(price)
        }
        val given = explicit ?: 0.0
        if (given > 0) return Money.round2(given)
        val pid = productId ?: return 0.0
        val card = costPrice(pid)
        if (card > 0) return Money.round2(card * f)
        val last = lastPurchasePrice(pid) ?: return 0.0
        return Money.round2(last.unitCost * f)
    }

    /**
     * **سعر بداية سطر الشراء** (قاعدة مينا): آخر سعر شراء من نفس المورد ← آخر سعر شراء من أي مورد
     * ← تكلفة كارت الصنف ← صفر (واللي يكتب السعر). مع مصدر السعر عشان السطر يقوله.
     *
     * ده اللي بيمنع إن الشراء يبدأ بسعر البيع (العيب اللي كان بيخلّي تكلفة الشراء غلط).
     */
    data class StartPrice(
        val price: Double,
        /** same_supplier · any_supplier · card · none */
        val source: String,
        val supplier: String?,
        val date: String?,
    )

    fun purchaseStartPrice(productId: String, supplierId: String?): StartPrice {
        val same = supplierId?.let { lastPurchasePrice(productId, it) }
        if (same != null) return StartPrice(same.price, "same_supplier", same.supplier, same.date)
        val any = lastPurchasePrice(productId)
        if (any != null) return StartPrice(any.price, "any_supplier", any.supplier, any.date)
        val card = costPrice(productId)
        if (card > 0) return StartPrice(card, "card", null, null)
        return StartPrice(0.0, "none", null, null)
    }

    /**
     * **شراء بيحدّث تكلفة الصنف على الكارت فورًا** — جوّه نفس معاملة الحفظ، يعني أوفلاين
     * ومن غير أي خطوة تانية. بتتكتب على الجدول وعلى صف الصنف في ملف النسخة الاحتياطية مع بعض،
     * عشان اللي بيطلع في النسخة يطابق اللي على الجهاز.
     */
    /**
     * **إعادة سعر الشراء على الكارت من أحدث فاتورة شراء باقية** — بعد حذف أو تعديل شراء.
     *
     * المصدر واحد: نفس `lastPurchasePrice` اللي الشاشة بتعرضه، فالكارت والفاتورة ما يختلفوش.
     * الصنف اللي مبقاش عليه شراء خالص بيسيب سعره زي ما هو (مش بنصفّره — ممكن يكون سعر
     * اتكتب بإيد المستخدم).
     */
    private fun refreshPurchaseCost(productIds: Collection<String>) {
        for (pid in productIds.distinct()) {
            val latest = try { lastPurchasePrice(pid)?.unitCost ?: continue } catch (e: Throwable) { continue }
            if (latest <= 0.0) continue
            sql.exec("UPDATE products SET cost_price = ? WHERE id = ?", listOf(latest, pid))
            updateRowInChunks("products", pid) { it.put("cost_price", latest) }
        }
    }

    /**
     * **تكلفة الصنف من أحدث فاتورة شراء بالتاريخ** (قرار مينا ١ يناير، ٧:٥١ و٧:٥٣).
     *
     * قبل كده كانت بتتكتب من السطر اللي في الإيد: فلو سجّلت شراء ٥ يناير **بعد** شراء ٢٠ يناير،
     * كارت الصنف ياخد سعر ٥ يناير — وده غلط. القاعدة: **أقصى تاريخ فاتورة**، والسطر اللي
     * بيتحفظ ما بياخدش أولوية على تاريخه. (لو التواريخ متساوية: الأعلى `created_ms`.)
     */
    private fun applyPurchaseCost(type: String, lines: List<DraftLine>) {
        if (type != "purchase") return
        refreshPurchaseCost(lines.mapNotNull { it.productId })
    }

    /**
     * **الفاتورة الأصلية للمرتجع**: بنودها وأسعارها وتكلفتها اللي اتثبتت وقت البيع — مش سعر النهاردة.
     * المرتجع بياخد الأصل بالحرف، والسطر بيفضل قابل للتعديل زي أي سطر.
     */
    /**
     * **تعبئة `credit_limit` من الملف مرة واحدة** (الترقية لـADDITIONS=١٠): بنقرا تشنكات الأطراف
     * ونكتب العمود. بعد كده أي قراءة لحد الائتمان بتيجي من العمود — مسار الفاتورة ما بيلمسش JSON.
     */
    private fun backfillCreditLimits() {
        try {
            for (r in sql.query("SELECT data FROM chunks WHERE tbl = ? ORDER BY seq", listOf("parties"))) {
                val blob = r[0] as? ByteArray ?: continue
                val text = try {
                    java.util.zip.GZIPInputStream(blob.inputStream(), 1 shl 15)
                        .reader(Charsets.UTF_8).readText()
                } catch (e: Throwable) {
                    continue
                }
                val arr = try { org.json.JSONArray(text) } catch (e: Throwable) { continue }
                for (i in 0 until arr.length()) {
                    val o = arr.optJSONObject(i) ?: continue
                    val id = o.optString("id", "")
                    if (id.isEmpty()) continue
                    if (!o.has("credit_limit") || o.isNull("credit_limit")) continue
                    val v = o.optDouble("credit_limit", 0.0)
                    if (v <= 0.0) continue
                    sql.exec("UPDATE parties SET credit_limit = ? WHERE id = ?", listOf(v, id))
                }
            }
        } catch (ignored: Throwable) {
            // التعبئة ما تفشلش فتح البرنامج: العمود بيفضل فاضي = مفيش حد معروف.
        }
    }

    /** **حد الائتمان للطرف**: `null` = مفيش حد (مش صفر). */
    fun partyCreditLimit(id: String): Double? {
        val v = (sql.query("SELECT COALESCE(credit_limit,0) FROM parties WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? Number)?.toDouble() ?: return null
        return if (v > 0.0) Money.round2(v) else null
    }

    /** **رصيد الطرف النهاردة** من العمود اللي بيتحسب مع كل مستند — مش من جمع الفواتير. */
    fun partyBalanceOf(id: String): Double =
        (sql.query("SELECT COALESCE(balance,0) FROM parties WHERE id = ? LIMIT 1", listOf(id))
            .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0

    data class RefInvoice(
        val id: String,
        val number: String,
        val type: String,
        val partyId: String?,
        val partyName: String,
        val lines: List<DraftLine>,
        /** خصم الفاتورة الأصلية — المرتجع بياخد نصيبه منه بنسبة قيمته. */
        val discount: Double = 0.0,
        /** إجمالي بنود الأصل — مقام النسبة. */
        val subtotal: Double = 0.0,
        /** ضريبة الأصل المحفوظة عليه — المرتجع بياخد نصيبه منها تراكمي. */
        val taxAmount: Double = 0.0,
        /** إجمالي الإضافات على الأصل. */
        val extraCharges: Double = 0.0,
        /** سطور الإضافات الأصلية (بأسمائها) — بتتنقل للمرتجع زي ما هي. */
        val extraChargesRaw: String? = null,
    )

    /** إجمالي بنود المرتجعات السابقة على نفس الأصل وضريبتها وإضافتها — لمعادلة النصيب التراكمي. */
    data class ReturnTotals(val subtotal: Double, val tax: Double, val extras: Double = 0.0)

    /**
     * **اللي اترجع خلاص من الأصل ده**: مجموع بنود المرتجعات المحتفظ بيها وضريبتها.
     * من غيره كل مرتجع بيقرّب نصيبه لوحده، ومجموع المرتجعات يختلف عن ضريبة الأصل بقرش.
     */
    /**
     * **الكمية المرتجعة قبل كده** لكل صنف على فاتورة أصل — السقف اللي أي مرتجع جديد بيقف عنده.
     * (عيب ٨: مفيش أي مكان كان بيعرف الكمية اترجعت قد إيه، فكان ممكن يترجّع أكتر من اللي اتباع.)
     */
    fun returnedQty(origInvoiceId: String): Map<String, Double> =
        sql.query(
            """SELECT COALESCE(t.product_id,''),
                      COALESCE(SUM(COALESCE(t.qty,0) * COALESCE(t.unit_factor,1)),0)
               FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
               WHERE i.ref_invoice_id = ? AND COALESCE(i.kept,1) = 1
                 AND t.product_id IS NOT NULL AND t.product_id <> ''
               GROUP BY COALESCE(t.product_id,'')""",
            listOf(origInvoiceId),
        ).mapNotNull { r ->
            val pid = r[0] as? String ?: return@mapNotNull null
            pid to ((r[1] as? Number)?.toDouble() ?: 0.0)
        }.toMap()

    fun previousReturns(origInvoiceId: String): ReturnTotals {
        val row = sql.query(
            """SELECT COALESCE(SUM(COALESCE(subtotal,0)),0), COALESCE(SUM(COALESCE(tax_amount,0)),0),
                      COALESCE(SUM(COALESCE(extra_charges,0)),0)
               FROM invoices WHERE ref_invoice_id = ? AND COALESCE(kept,1) = 1""",
            listOf(origInvoiceId),
        ).firstOrNull()
        return ReturnTotals(
            subtotal = (row?.get(0) as? Number)?.toDouble() ?: 0.0,
            tax = (row?.get(1) as? Number)?.toDouble() ?: 0.0,
            extras = (row?.get(2) as? Number)?.toDouble() ?: 0.0,
        )
    }

    fun returnSource(refInvoiceId: String): RefInvoice? {
        val head = sql.query(
            """SELECT COALESCE(number,''), COALESCE(type,''), party_id, COALESCE(party_name,''),
                      COALESCE(discount,0), COALESCE(subtotal,0), COALESCE(tax_amount,0),
                      COALESCE(extra_charges,0), extra_charges_raw
               FROM invoices WHERE id = ? LIMIT 1""",
            listOf(refInvoiceId),
        ).firstOrNull() ?: return null
        val lines = sql.query(
            // **خصم السطر بينتقل للمرتجع** (عيب ٧): بند اتشرى بخصم ١٠٪ واترجّع كان بيرجّع
            // الإجمالي كامل، فالعميل بياخد أكتر من اللي دفع.
            """SELECT t.product_id, COALESCE(t.product_name,''), t.unit, COALESCE(t.qty,0),
                      COALESCE(t.price,0), COALESCE(t.unit_factor,1), COALESCE(t.unit_cost,0),
                      COALESCE(t.discount_kind,''), COALESCE(t.discount_value,0)
               FROM invoice_items t WHERE t.invoice_id = ? ORDER BY t.rowid""",
            listOf(refInvoiceId),
        ).map {
            DraftLine(
                productId = it[0] as? String,
                productName = it[1] as? String ?: "",
                unit = it[2] as? String,
                qty = (it[3] as? Number)?.toDouble() ?: 0.0,
                price = (it[4] as? Number)?.toDouble() ?: 0.0,
                unitFactor = (it[5] as? Number)?.toDouble() ?: 1.0,
                unitCost = ((it[6] as? Number)?.toDouble() ?: 0.0).takeIf { c -> c > 0 },
                discountKind = (it[7] as? String)?.ifBlank { null },
                discountValue = (it[8] as? Number)?.toDouble() ?: 0.0,
            )
        }
        return RefInvoice(
            id = refInvoiceId,
            number = head[0] as? String ?: "",
            type = head[1] as? String ?: "",
            partyId = head[2] as? String,
            partyName = head[3] as? String ?: "",
            lines = lines,
            discount = (head[4] as? Number)?.toDouble() ?: 0.0,
            subtotal = (head[5] as? Number)?.toDouble() ?: 0.0,
            taxAmount = (head[6] as? Number)?.toDouble() ?: 0.0,
            extraCharges = (head[7] as? Number)?.toDouble() ?: 0.0,
            extraChargesRaw = head[8] as? String,
        )
    }

    /** رقم المستند من معرّفه — للمرتجع اللي بيعرض الفاتورة الأصلية. */
    fun invoiceNumber(id: String): String? =
        sql.query("SELECT number FROM invoices WHERE id = ? LIMIT 1", listOf(id)).firstOrNull()?.get(0) as? String

    fun countItems(): Int =
        (sql.query("SELECT COUNT(*) FROM products WHERE " + companyClause()).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0

    /**
     * **رصيد مش متطابق**: الرقم المخزّن (`products.qty`) مقابل الرقم الحقيقي (`qty_on_hand`).
     *
     * المستندات اللي بتتحفظ من البرنامج بتتحسب في `qty_on_hand` بس، فـ`products.qty` بيفضل رقم
     * قديم لحد ما جرد يلمسه. الشاشة بتعرض الاتنين عشان مينا يشوفهم — **مفيش تصليح تلقائي**.
     */
    data class StockGap(
        val id: String,
        val name: String,
        val stored: Double,
        val onHand: Double,
        /** صافي المستندات اللي لسه ما اتطبقتش على الرقم المخزّن (بعد آخر جرد) — زي `recomputeStock`. */
        val delta: Double = 0.0,
        /** آخر حركة على الصنف: التاريخ واسمها. */
        val lastMoveAt: String? = null,
        val lastMoveLabel: String? = null,
    ) {
        val diff: Double get() = Money.round2(onHand - stored)

        /** الفرق متفسّر بصافي المستندات؟ لو لأ، يبقى فيه مصدر كتابة تالت للرقم المخزّن. */
        val explained: Boolean get() = Math.abs(diff - delta) < 0.004
    }

    /** شرط «الرقمين مختلفين» — نفس تعبير القراءة في كل مكان (`qty_on_hand` بيرجع لـ`qty` لو مش محسوب). */
    private val stockGapWhere =
        "ABS(COALESCE(qty,0) - COALESCE(qty_on_hand, COALESCE(qty,0))) > 0.004"

    /** كام صنف رقمه المخزّن مش مساوي لرصيده الحقيقي. */
    fun stockMismatchCount(): Int =
        (sql.query("SELECT COUNT(*) FROM products WHERE $stockGapWhere", emptyList<String>())
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0

    /** **أرصدة مش متطابقة** — للعرض والمراجعة بس؛ مفيش صف بيتصلّح من هنا. */
    fun stockMismatches(limit: Int = 50, offset: Int = 0): List<StockGap> =
        sql.query(
            """SELECT p.id, COALESCE(p.name,''), COALESCE(p.qty,0),
                      COALESCE(p.qty_on_hand, COALESCE(p.qty,0)),
                      COALESCE((SELECT SUM(CASE WHEN i.type IN ('purchase','sale_return') THEN 1 ELSE -1 END)
                                         * t.qty * COALESCE(t.unit_factor,1)
                                FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
                                WHERE t.product_id = p.id AND COALESCE(i.stock_applied,0) = 0
                                  AND (p.count_ms IS NULL OR COALESCE(i.created_ms,0) > p.count_ms)), 0)
               FROM products p
               WHERE $stockGapWhere
               ORDER BY ABS(COALESCE(p.qty,0) - COALESCE(p.qty_on_hand, COALESCE(p.qty,0))) DESC, p.name
               LIMIT ? OFFSET ?""",
            listOf(limit, offset),
        ).let { rows ->
            // **استعلامين للصفحة كلها مش اتنين لكل صف** (مراجعة ١ يناير): التشخيص كان بيعمل
            // ٤١ استعلام على خيط الواجهة لـ٢٠ صنف. دلوقتي ٢ بس، والنتيجة بالحرف زي الأول.
            val lastByProduct = lastMovementsFor(rows.mapNotNull { it[0] as? String })
            rows.map {
            val id = it[0] as String
            val last = lastByProduct[id]
            StockGap(
                id = id,
                name = it[1] as? String ?: "",
                stored = Money.round2((it[2] as? Number)?.toDouble() ?: 0.0),
                onHand = Money.round2((it[3] as? Number)?.toDouble() ?: 0.0),
                delta = Money.round2((it[4] as? Number)?.toDouble() ?: 0.0),
                lastMoveAt = last?.first,
                lastMoveLabel = last?.second,
            )
            }
        }

    /**
     * **آخر حركة لكل صنف في الصفحة** — استعلامين بس مهما كان عدد الصفوف (بدل استعلامين لكل صف).
     * النتيجة نفس [lastMovementOf] بالحرف، والحساب نفسه في [lastMovementLabel] عشان ما يبقاش
     * فيه نسختين من القاعدة.
     */
    private fun lastMovementsFor(productIds: Collection<String>): Map<String, Pair<String, String>> {
        val ids = productIds.distinct()
        if (ids.isEmpty()) return emptyMap()
        val marks = ids.joinToString(",") { "?" }
        val args: List<Any?> = ids
        val docs = HashMap<String, List<Any?>>()
        for (r in sql.query(
            """SELECT t.product_id, COALESCE(i.type,''), COALESCE(i.created_at,''), COALESCE(i.created_ms,0)
               FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
               WHERE t.product_id IN ($marks)
               ORDER BY COALESCE(i.created_ms,0) DESC""",
            args,
        )) {
            val pid = r[0] as? String ?: continue
            // **بنشيل عمود `product_id`**: `lastMovementLabel` بيقرا النوع من العمود الأول،
            // فلو سيبنا المعرّف كان بيرجّع الـid مكان اسم الحركة (عيب مراجعة ١ يناير).
            if (!docs.containsKey(pid)) docs[pid] = r.drop(1)
        }
        val moves = HashMap<String, List<Any?>>()
        for (r in sql.query(
            """SELECT product_id, COALESCE(kind,''), COALESCE(created_at,''), COALESCE(created_ms,0)
               FROM stock_movements WHERE product_id IN ($marks)
               ORDER BY COALESCE(created_ms,0) DESC""",
            args,
        )) {
            val pid = r[0] as? String ?: continue
            if (!moves.containsKey(pid)) moves[pid] = r.drop(1)
        }
        val out = HashMap<String, Pair<String, String>>(ids.size * 2)
        for (pid in ids) {
            lastMovementLabel(docs[pid], moves[pid])?.let { out[pid] = it }
        }
        return out
    }

    /** آخر حركة على الصنف — مستند أو حركة مخزن، الأحدث فيهم. */
    private fun lastMovementOf(productId: String): Pair<String, String>? =
        lastMovementsFor(listOf(productId))[productId]

    /** الحساب نفسه: واحد للصف الواحد وللصفحة كلها. */
    private fun lastMovementLabel(doc: List<Any?>?, mv: List<Any?>?): Pair<String, String>? {
        val docAt = doc?.get(1) as? String
        val mvAt = mv?.get(1) as? String
        // **المقارنة على العمود الرقمي** (١ يناير ٢٠٢٧): `created_ms` المخزّن هو الحقيقة.
        // المقارنة على نص التاريخ كانت بتقع على ٠ لأي نص مش مفهوم، فحركة مخزن بتاريخ
        // غريب كانت تطلع أقدم من المستند. ولو الرقم مش موجود (صفوف قديمة) بنفكّ نص
        // `created_at`؛ ولو ده كمان مش مفهوم بنقول «تاريخ غير معروف» بدل ما ندّعي الأقدمية.
        val docMsStored = (doc?.get(2) as? Number)?.toLong() ?: 0L
        val mvMsStored = (mv?.get(2) as? Number)?.toLong() ?: 0L
        val docMs = if (docMsStored > 0L) docMsStored else (epochMs(docAt) ?: 0L)
        val mvMs = if (mvMsStored > 0L) mvMsStored else (epochMs(mvAt) ?: 0L)
        return when {
            docAt == null && mvAt == null -> null
            mvMs > docMs -> dateText(mvAt) to when (val kind = mv?.get(0) as? String) {
                "count" -> "جرد"
                "transfer_in" -> "تحويل داخل"
                "transfer_out" -> "تحويل خارج"
                else -> if (kind.isNullOrBlank()) "حركة مخزن" else kind
            }
            else -> (if (docMs > 0L) dateText(docAt) else "تاريخ غير معروف") to
                docLabel(doc?.get(0) as? String ?: "")
        }
    }

    /**
     * **فلتر قايمة الأصناف**: بحث + حالة المخزون + ترتيب.
     * الحالة: `out` خلص · `low` وصل حد الطلب · `in` فيه رصيد.
     * الترتيب: `name_asc` (الافتراضي) · `name_desc` · `qty_desc` · `qty_asc`.
     */
    data class ItemFilter(
        val query: String? = null,
        val status: String? = null,
        /** **الافتراضي «الأحدث»** (قرار مينا ١ يناير ٢٠٢٧) — اللي ضفته دلوقتي يطلع فوق. */
        val sort: String = "newest",
        /** **قسم واحد بس** — فاضي معناه كل الأقسام. */
        val category: String? = null,
        /** **استبعاد الموقوف** (عيب ٤٩): الشاشة بتمسك الأصناف الشغّالة بس. */
        val excludeStopped: Boolean = false,
    )

    private fun itemWhere(f: ItemFilter): Pair<String, MutableList<Any?>> {
        val where = ArrayList<String>()
        val args = ArrayList<Any?>()
        where.add(companyClause())
        when (f.status) {
            "out" -> where.add("COALESCE(qty_on_hand,0) <= 0.004")
            "low" -> where.add("COALESCE(qty_on_hand,0) > 0.004 AND COALESCE(min_qty,0) > 0.004 AND COALESCE(qty_on_hand,0) <= min_qty")
            "in" -> where.add("COALESCE(qty_on_hand,0) > 0.004")
        }
        // **الموقوف بره القايمة** (عيب ٤٩): `stopped_at` فاضي = شغّال. الصنف الموقوف بيفضل
        // في الفواتير القديمة والتقارير — بيتشال من قايمة البيع/طلب العميل بس.
        if (f.excludeStopped) where.add("COALESCE(stopped_at,'') = ''")
        if (!f.category.isNullOrBlank()) {
            where.add("COALESCE(category,'') = ?")
            args.add(f.category.trim())
        }
        val q = f.query?.trim().orEmpty()
        if (q.isNotEmpty()) {
            // **الفهرس الأول** (١ يناير ٢٠٢٧): trigram بيلاقي أي جزء من الاسم/الكود/الباركود
            // من غير ما يمسح الجدول. لو FTS5 مش متاح، LIKE زي الأول — نفس النتيجة.
            val match = itemMatch(q)
            if (match != null) {
                where.add("id IN (SELECT item_id FROM item_fts WHERE item_fts MATCH ?)")
                args.add(match)
            } else {
                // **الكود البديل كمان** — المندوب بيدوّر باللي مكتوب على العلبة.
                where.add("(name LIKE ? OR code LIKE ? OR barcode LIKE ? OR alt_code LIKE ?)")
                args.add("%$q%"); args.add("%$q%"); args.add("%$q%"); args.add("%$q%")
            }
        }
        if (where.isEmpty()) where.add("1=1")
        return where.joinToString(" AND ") to args
    }

    private fun itemOrder(sort: String): String = when (sort) {
        // **الأحدث**: اللي اتضاف آخر واحد فوق. الصنف القديم اللي ملوش تاريخ (٠) بيروح آخر
        // القايمة — وهو فعلاً الأقدم (قرار مينا ١ يناير ٢٠٢٧).
        "newest" -> "COALESCE(created_ms,0) DESC, name ASC"
        "name_desc" -> "name DESC"
        "qty_desc" -> "COALESCE(qty_on_hand,0) DESC, name ASC"
        "qty_asc" -> "COALESCE(qty_on_hand,0) ASC, name ASC"
        else -> "name ASC"
    }

    fun countItemsFiltered(f: ItemFilter): Int {
        val (where, args) = itemWhere(f)
        return (sql.query("SELECT COUNT(*) FROM products WHERE $where", args).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }

    fun pageItemsFiltered(offset: Int, limit: Int, f: ItemFilter): List<ItemRow> {
        val (where, args) = itemWhere(f)
        args.add(limit); args.add(offset)
        return sql.query(
            "SELECT id, name, code, unit, qty_on_hand, qty, min_qty, COALESCE(stopped_at,''), COALESCE(category,'') FROM products WHERE $where " +
                "ORDER BY " + itemOrder(f.sort) + " LIMIT ? OFFSET ?",
            args,
        ).map {
            ItemRow(
                id = it[0] as String,
                name = it[1] as? String ?: "",
                code = it[2] as? String,
                unit = it[3] as? String,
                onHand = Money.round2((it[4] as? Number)?.toDouble() ?: 0.0),
                stored = (it[5] as? Number)?.toDouble() ?: 0.0,
                minQty = (it[6] as? Number)?.toDouble() ?: 0.0,
                stopped = (it[7] as? String).orEmpty().isNotBlank(),
                category = (it[8] as? String)?.ifBlank { null },
            )
        }
    }

    /** **أقسام الأصناف** (#94): الأقسام المستخدمة فعلًا + الافتراضيين «بقالة» و«مشروبات». */
    fun categories(): List<String> {
        val used = sql.query(
            "SELECT DISTINCT TRIM(COALESCE(category,'')) FROM products WHERE TRIM(COALESCE(category,'')) <> '' ORDER BY 1",
            emptyList<String>(),
        ).mapNotNull { (it[0] as? String)?.ifBlank { null } }
        val defaults = listOf("بقالة", "مشروبات")
        return (defaults + used.filter { it !in defaults }).distinct()
    }

    /**
     * **قايمة الأصناف للاختيار** (الفاتورة · الطلبية · قوايم الأسعار · اللافتات): الأصناف
     * **الموقوفة مش بتظهر** — قرار مينا ٧ ديسمبر: الموقوف يختفي من قوايم البيع وصفحة الطلب.
     * `includeStopped = true` للحالات اللي محتاجة تشوف الكل (زي البحث في المخزون).
     */
    fun itemsPage(offset: Int, limit: Int, query: String? = null, includeStopped: Boolean = false): List<ItemRow> {
        val stopFilter = if (includeStopped) "" else " AND COALESCE(stopped_at,'') = ''"
        val q = query?.trim().orEmpty()
        val rows = if (q.isEmpty()) {
            sql.query(
                "SELECT id, name, code, alt_code, unit, qty_on_hand, qty, min_qty FROM products WHERE " +
                    companyClause() + stopFilter + " ORDER BY name LIMIT ? OFFSET ?",
                listOf(limit, offset),
            )
        } else {
            // **نفس بحث شاشة المخزون** (عيب ٢٧): الفهرس المطبَّع أول — أ/إ/آ→ا · ى/ئ→ي · ؤ→و ·
            // ة→ه وبلا تشكيل — فـ«قهوه» بتلاقي «قهوة» و«احمد» بتلاقي «أحمد». قبل كده المسار ده
            // كان LIKE على النص الخام، فكان بيرجع صفر لنفس الكلمة اللي شاشة المخزون بتلاقيها،
            // وكان بيمسح الجدول كله بدل ما يستخدم الفهرس.
            // LIKE بيفضل **fallback** لو FTS5 مش متاح (نفس قاعدة `itemWhere`).
            val match = itemMatch(q)
            if (match != null) {
                sql.query(
                    "SELECT id, name, code, alt_code, unit, qty_on_hand, qty, min_qty FROM products " +
                        "WHERE id IN (SELECT item_id FROM item_fts WHERE item_fts MATCH ?) AND " + companyClause() +
                        stopFilter + " ORDER BY name LIMIT ? OFFSET ?",
                    listOf(match, limit, offset),
                )
            } else {
                // **الكود أو الرقم البديل** — المندوب بيدوّر باللي مكتوب على العلبة.
                sql.query(
                    "SELECT id, name, code, alt_code, unit, qty_on_hand, qty, min_qty FROM products " +
                        "WHERE (name LIKE ? OR code LIKE ? OR alt_code LIKE ? OR barcode LIKE ?) AND " + companyClause() +
                        stopFilter + " ORDER BY name LIMIT ? OFFSET ?",
                    listOf("%$q%", "%$q%", "%$q%", "%$q%", limit, offset),
                )
            }
        }
        return rows.map {
            ItemRow(
                id = it[0] as String,
                name = it[1] as? String ?: "",
                code = it[2] as? String,
                unit = it[4] as? String,
                onHand = Money.round2((it[5] as? Number)?.toDouble() ?: 0.0),
                stored = (it[6] as? Number)?.toDouble() ?: 0.0,
                minQty = (it[7] as? Number)?.toDouble() ?: 0.0,
                altCode = it[3] as? String,
            )
        }
    }

    /**
     * **استعلام سعر الصنف**: كل مرة اشترينا فيها الصنف، من فواتير الشراء الفعلية —
     * مش سعر محفوظ في الكارت. التاريخ والمورد والسعر والكمية، الأحدث الأول.
     */
    data class PriceHit(
        val date: String,
        val supplier: String,
        val price: Double,
        val qty: Double,
        val number: String,
        val invoiceId: String,
    )

    /** ملخّص فوق القايمة: آخر سعر · أقل سعر · متوسط آخر ٣. */
    data class PriceSummary(val last: Double, val lowest: Double, val avgLast3: Double, val count: Int)

    /** شرط واحد لكل الاستعلامات: بند في فاتورة شراء محتفظ بيها. */
    private val purchaseLineWhere =
        " FROM invoice_items i JOIN invoices v ON v.id = i.invoice_id " +
            "WHERE i.product_id = ? AND v.type = 'purchase' AND COALESCE(v.kept, 1) = 1"

    /** عدد مرات الشراء — بيتعرض «١٢ مرة شراء» بدل ما الشاشة تلف على كل الصفوف. */
    fun purchaseCount(productId: String): Int =
        (sql.query("SELECT COUNT(*)" + purchaseLineWhere, listOf(productId))
            .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0

    fun purchasePriceSummary(productId: String): PriceSummary? {
        val count = purchaseCount(productId)
        if (count == 0) return null
        // **استعلام واحد** لأول ٣ صفوف (الأحدث)، وواحد للأقل سعر — مش لفّة في الرام.
        val top = sql.query(
            "SELECT i.price" + purchaseLineWhere + " ORDER BY v.created_ms DESC, v.number_tail DESC LIMIT 3",
            listOf(productId),
        ).mapNotNull { (it[0] as? Number)?.toDouble() }
        val lowest = (sql.query(
            "SELECT MIN(i.price)" + purchaseLineWhere, listOf(productId),
        ).firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0
        val last = top.firstOrNull() ?: 0.0
        val avg3 = if (top.isEmpty()) 0.0 else Money.round2(top.sum() / top.size)
        return PriceSummary(last = Money.round2(last), lowest = Money.round2(lowest), avgLast3 = avg3, count = count)
    }

    /** صفحة من القايمة — ٢٠ سطر الأول، و«المزيد» بيزوّد ٢٠. */
    fun purchasePricePage(productId: String, offset: Int, limit: Int): List<PriceHit> =
        sql.query(
            "SELECT v.cairo_day, v.party_name, i.price, i.qty, v.number, v.id" + purchaseLineWhere +
                " ORDER BY v.created_ms DESC, v.number_tail DESC LIMIT ? OFFSET ?",
            listOf(productId, limit, offset),
        ).map {
            PriceHit(
                date = it[0] as? String ?: "",
                supplier = it[1] as? String ?: "",
                price = Money.round2((it[2] as? Number)?.toDouble() ?: 0.0),
                qty = Money.round2((it[3] as? Number)?.toDouble() ?: 0.0),
                number = it[4] as? String ?: "",
                invoiceId = it[5] as String,
            )
        }

    /**
     * **البحث بالباركود** (المسح بالكاميرا): الباركود الجديد أولًا، وبعده الكود — أصناف كتير
     * اتسجل باركودها في خانة الكود قبل ما تبقى فيه خانة باركود، فلازم تتلاقى بالمسح زي ما هي.
     * `matches` عدد المطابقات: لو الباركود على أكتر من صنف، الشاشة تقولها بدل ما تختار بالسكوت.
     */
    data class BarcodeHit(val id: String, val name: String, val unit: String?, val salePrice: Double, val matches: Int)

    fun byBarcode(scanned: String): BarcodeHit? {
        val code = scanned.trim()
        if (code.isEmpty()) return null
        // الأول بالحرف (وبيتخدم الفهرس)، ولو مفيش بنجرب من غير حساسية لحالة الحروف.
        val rows = barcodeRows(code, caseInsensitive = false).ifEmpty { barcodeRows(code, caseInsensitive = true) }
        val first = rows.firstOrNull() ?: return null
        return BarcodeHit(
            id = first[0] as String,
            name = first[1] as? String ?: "",
            unit = first[2] as? String,
            salePrice = (first[3] as? Number)?.toDouble() ?: 0.0,
            matches = rows.size,
        )
    }

    /** المطابقات: اللي باركوده هو المكتوب الأول، وبعده اللي كوده هو. */
    private fun barcodeRows(code: String, caseInsensitive: Boolean): List<List<Any?>> {
        val eq = if (caseInsensitive) "= ? COLLATE NOCASE" else "= ?"
        return sql.query(
            """SELECT id, name, unit, sale_price,
                      CASE WHEN barcode $eq THEN 0 ELSE 1 END AS hit
               FROM products
               WHERE (barcode $eq OR code $eq) AND """ + companyClause() + """
               ORDER BY hit, name LIMIT 5""",
            listOf(code, code, code),
        )
    }

    /** الباركود اللي بيتطبع على الليبل: الباركود، ولو فاضي الكود القديم (زي ما كان قبل كده). */
    fun barcodeFor(productId: String): String? =
        sql.query(
            "SELECT COALESCE(NULLIF(TRIM(barcode), ''), NULLIF(TRIM(code), '')) FROM products WHERE id = ? AND " +
                companyClause() + " LIMIT 1",
            listOf(productId),
        ).firstOrNull()?.get(0) as? String

    /** مين كمان مسجّل عليه نفس الباركود؟ — قبل الحفظ، عشان صنفين ما ياخدوش نفس الباركود بالسكوت. */
    fun barcodeOwner(barcode: String, excludeId: String? = null): String? {
        val code = barcode.trim()
        if (code.isEmpty()) return null
        return sql.query(
            "SELECT name FROM products WHERE barcode = ? AND id <> ? AND " + companyClause() + " LIMIT 1",
            listOf(code, excludeId ?: ""),
        ).firstOrNull()?.get(0) as? String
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
        val deltaUsed: Double,
        val countAt: Long?,
        val onHand: Double,
        val minQty: Double,
        val movements: List<ItemMovement>,
        val countRows: List<ItemMovement>,
        /**
         * **عدد الحركات اللي بتدخل في الرصيد فعلًا** — من غير سقف العرض (٤٠٠).
         * `movements` بتعرض آخر ٤٠٠ سطر بس، فلو الرقم ده أكبر يبان «معروض ٤٠٠ من أصل N»
         * بدل ما سطر يقول «مجموع السطور يساوي الحركة اللي فوق» وهو مش صحيح.
         */
        val unappliedCount: Int = 0,
        /** بيانات كارت الصنف اللي شاشة التعديل بتحتاجها. */
        val code: String? = null,
        val unit2Name: String? = null,
        val unit2Factor: Double = 0.0,
        val unit2Price: Double = 0.0,
        val unit3Name: String? = null,
        val unit3Factor: Double = 0.0,
        val unit3Price: Double = 0.0,
        val unit4Name: String? = null,
        val unit4Factor: Double = 0.0,
        val unit4Price: Double = 0.0,
        val salePrice: Double = 0.0,
        val costPrice: Double = 0.0,
        /** الباركود المسجّل على الصنف — خانة التعديل بتقراها. */
        val barcode: String? = null,
        /** **عروض الكميات** على كارت الصنف. */
        val tiers: List<QtyTier> = emptyList(),
        /** **عروض الكميات** (نسبة/مبلغ/هدية) على كارت الصنف. */
        val offers: List<QtyOffer> = emptyList(),
        val altCode: String? = null,
        /** **وقت إيقاف الصنف** — فاضي معناه بيتباع. شاشة التعديل بتحافظ عليه زي ما هو. */
        val stoppedAt: String? = null,
        /** **قسم الصنف** — بيظهر في كارت الصنف وبيتحفظ مع التعديل. */
        val category: String? = null,
    )

    fun itemDetail(id: String): ItemDetail? {
        val head = sql.query(
            """SELECT id, name, unit, qty, qty_delta, qty_on_hand, min_qty, count_ms, delta_after_count,
                      code, unit2_name, unit2_factor, unit2_price, sale_price, cost_price,
                      unit3_name, unit3_factor, unit3_price, unit4_name, unit4_factor, unit4_price, barcode, alt_code,
                      COALESCE(stopped_at,''), COALESCE(category,'')
               FROM products WHERE id = ? LIMIT 1""",
            listOf(id),
        ).firstOrNull() ?: return null
        val countMs = (head[7] as? Number)?.toLong()
        val deltaUsed = if (countMs != null) (head[8] as? Number)?.toDouble() ?: 0.0 else (head[4] as? Number)?.toDouble() ?: 0.0
        // نفس فلتر الرصيد بالحرف، بس عدّ من غير سقف العرض.
        val afterCount = if (countMs != null) " AND COALESCE(i.created_ms, 0) > $countMs" else ""
        val unappliedCount = ((sql.query(
            """SELECT COUNT(*) FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
               WHERE t.product_id = ? AND COALESCE(i.stock_applied, 0) = 0$afterCount""",
            listOf(id),
        ).firstOrNull()?.get(0) as? Number)?.toInt()) ?: 0

        val movements = sql.query(
            """SELECT i.type, i.number, i.created_at, t.qty, COALESCE(t.unit_factor, 1),
                      COALESCE(i.stock_applied, 0), COALESCE(i.created_ms, 0)
               FROM invoice_items t JOIN invoices i ON i.id = t.invoice_id
               WHERE t.product_id = ? ORDER BY i.created_at DESC LIMIT 400""",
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
                date = dateText(it[2] as? String),
                effect = Money.round2(sign * qty * factor),
                counted = false,
                // المستند ده بيدخل في الرصيد المعروض؟ لازم يكون مش متطبّق، وبعد آخر جرد.
                alreadyApplied = ((it[5] as? Number)?.toInt() ?: 0) != 0 ||
                    (countMs != null && ((it[6] as? Number)?.toLong() ?: 0L) <= countMs),
            )
        }

        val counts = sql.query(
            "SELECT qty, created_at, kind FROM stock_movements WHERE product_id = ? ORDER BY created_at DESC LIMIT 100",
            listOf(id),
        ).map {
            // **الاسم من نوع الحركة**: التحويل بيكتب حركتين هنا، وكانت الشاشة بتسمّيهم كلهم «جرد».
            // الحركات القديمة اللي `kind` بتاعها فاضي بتفضل «جرد» زي ما كانت — مش بتتلمس.
            val kind = (it[2] as? String)?.takeIf { s -> s.isNotBlank() } ?: "count"
            ItemMovement(
                kind = kind,
                label = when (kind) {
                    "count" -> "جرد"
                    "transfer_in" -> "تحويل داخل"
                    "transfer_out" -> "تحويل خارج"
                    else -> kind
                },
                number = "",
                date = dateText(it[1] as? String),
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
            deltaUsed = deltaUsed,
            countAt = countMs,
            onHand = Money.round2((head[5] as? Number)?.toDouble() ?: 0.0),
            minQty = (head[6] as? Number)?.toDouble() ?: 0.0,
            movements = movements,
            countRows = counts,
            unappliedCount = unappliedCount,
            code = head[9] as? String,
            unit2Name = head[10] as? String,
            unit2Factor = (head[11] as? Number)?.toDouble() ?: 0.0,
            unit2Price = (head[12] as? Number)?.toDouble() ?: 0.0,
            salePrice = (head[13] as? Number)?.toDouble() ?: 0.0,
            costPrice = (head[14] as? Number)?.toDouble() ?: 0.0,
            unit3Name = head[15] as? String,
            unit3Factor = (head[16] as? Number)?.toDouble() ?: 0.0,
            unit3Price = (head[17] as? Number)?.toDouble() ?: 0.0,
            unit4Name = head[18] as? String,
            unit4Factor = (head[19] as? Number)?.toDouble() ?: 0.0,
            unit4Price = (head[20] as? Number)?.toDouble() ?: 0.0,
            barcode = head[21] as? String,
            tiers = qtyTiers(id),
            offers = qtyOffers(id),
            altCode = head[22] as? String,
            stoppedAt = (head[23] as? String)?.ifBlank { null },
            category = (head[24] as? String)?.ifBlank { null },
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

    /**
     * **عدّاد الفواتير** — نفس فلتر القايمة بالحرف (الشركة + المحتفظ بيه + نطاق المندوب).
     * قبل كده كان بيفلتر بالشركة بس، فالرئيسية كانت بتقول ١٠٨٣٢ والقايمة أقل (المكرر
     * وشغل المناديب التانيين). رقم واحد لكل شاشة.
     */
    fun countInvoices(): Int = countInvoicesFiltered(InvoiceFilter())

    /**
     * **إجمالي الفواتير في القاعدة** — بلا أي فلتر (لا شركة ولا `kept` ولا نطاق مندوب).
     * **للتشخيص بس**: شاشة التشخيص بتقول «القاعدة فيها كام»، والشاشات بتقول «المستخدم
     * شايف كام» — وده رقمين مختلفين عن قصد.
     */
    fun countAllInvoicesRaw(): Int =
        (sql.query("SELECT COUNT(*) FROM invoices").firstOrNull()?.firstOrNull() as? Number)?.toInt() ?: 0

    fun hasData(): Boolean = sql.query("SELECT 1 FROM invoices LIMIT 1").isNotEmpty()

    /** صفحة من القايمة: الأحدث فوق — نفس ترتيب `compareNewest` في البرنامج الحالي. */
    /**
     * **فلتر قايمة الفواتير** — كله في SQL، مش تحميل القايمة وفلترتها في الكود.
     * التاريخ والنوع والطرف والحالة والبحث والترتيب، والترتيب على كل النتائج مش على الصفحة.
     */
    data class InvoiceFilter(
        val query: String? = null,
        val fromDay: String? = null,
        val toDay: String? = null,
        val types: List<String> = emptyList(),
        val partyId: String? = null,
        /** **نوع الطرف**: `customer` عملاء · `supplier` موردين — بيتجمع مع باقي الفلاتر. */
        val partyKind: String? = null,
        /** **طريقة الدفع** على المستند (كاش/فودافون كاش/…): أول طريقة في `paid_parts`. */
        val payMethod: String? = null,
        /** **مرتجعات بزيادة عن المباع**: مرتجع إجماليه أكبر من الفاتورة الأصلية. */
        val returnsOverSale: Boolean = false,
        /** `paid` مدفوع · `credit` آجل · `overdue` متأخر (آجل ومستحق قبل [overdueDay]). */
        val status: String? = null,
        val overdueDay: String? = null,
        /** `date_desc` (الافتراضي) · `date_asc` · `amount_desc` · `amount_asc` · `name_asc` · `name_desc` · `number_desc` · `number_asc`. */
        val sort: String = "date_desc",
    ) {
        /** الفلتر بيتحفظ نص واحد في الإعدادات، فبيرجع زي ما هو لما تفتح الشاشة تاني. */
        fun toJson(): String = JSONObject().apply {
            put("query", query ?: "")
            put("from", fromDay ?: "")
            put("to", toDay ?: "")
            put("types", JSONArray(types))
            put("party", partyId ?: "")
            put("partyKind", partyKind ?: "")
            put("payMethod", payMethod ?: "")
            put("overSale", returnsOverSale)
            put("status", status ?: "")
            put("overdue", overdueDay ?: "")
            put("sort", sort)
        }.toString()

        companion object {
            fun fromJson(raw: String?): InvoiceFilter {
                if (raw.isNullOrBlank()) return InvoiceFilter()
                return try {
                    val o = JSONObject(raw)
                    val arr = o.optJSONArray("types") ?: JSONArray()
                    InvoiceFilter(
                        query = o.optString("query", "").ifBlank { null },
                        fromDay = o.optString("from", "").ifBlank { null },
                        toDay = o.optString("to", "").ifBlank { null },
                        types = (0 until arr.length()).map { arr.optString(it, "") }.filter { it.isNotBlank() },
                        partyId = o.optString("party", "").ifBlank { null },
                        partyKind = o.optString("partyKind", "").ifBlank { null },
                        payMethod = o.optString("payMethod", "").ifBlank { null },
                        returnsOverSale = o.optBoolean("overSale", false),
                        status = o.optString("status", "").ifBlank { null },
                        overdueDay = o.optString("overdue", "").ifBlank { null },
                        sort = o.optString("sort", "date_desc").ifBlank { "date_desc" },
                    )
                } catch (e: Throwable) {
                    InvoiceFilter()
                }
            }
        }
    }

    private fun invoiceWhere(f: InvoiceFilter): Pair<String, MutableList<Any?>> {
        val where = ArrayList<String>()
        val args = ArrayList<Any?>()
        // **`kept = 1` مش `COALESCE(kept,1) = 1`** (مراجعة ١ يناير): التعبير على العمود بيلغي
        // الفهرس، فعدّ الفواتير كان بيلف الجدول كله (٦٤ مللي على ٣٠٠ ألف بدل ٥). الصفوف
        // القديمة اللي `kept` بتاعها فاضي بتتعبّى في `backfillKept`.
        where.add("kept = 1")
        // **الشركة النشطة**: قبل أي عدّ أو جمع.
        where.add(companyClause())
        // **نطاق المندوب**: فواتير غيره ما تظهرش ولا تتحسب.
        repClause()?.let { where.add(it) }
        f.fromDay?.takeIf { it.isNotBlank() }?.let { where.add("cairo_day >= ?"); args.add(it) }
        f.toDay?.takeIf { it.isNotBlank() }?.let { where.add("cairo_day <= ?"); args.add(it) }
        if (f.types.isNotEmpty()) {
            where.add("type IN (" + f.types.joinToString(",") { "?" } + ")")
            args.addAll(f.types)
        }
        f.partyId?.takeIf { it.isNotBlank() }?.let { where.add("party_id = ?"); args.add(it) }
        when (f.status) {
            "paid" -> where.add("COALESCE(remaining,0) <= 0.004")
            "credit" -> where.add("COALESCE(remaining,0) > 0.004")
            "overdue" -> {
                where.add("COALESCE(remaining,0) > 0.004")
                f.overdueDay?.takeIf { it.isNotBlank() }?.let { where.add("cairo_day <= ?"); args.add(it) }
            }
        }
        // **نوع الطرف** (عميل/مورد): subquery على فهرس الأطراف — مش join بيفرز الجدول كله.
        f.partyKind?.takeIf { it.isNotBlank() }?.let {
            where.add("party_kind = ?")
            args.add(it)
        }
        f.payMethod?.takeIf { it.isNotBlank() }?.let {
            where.add("pay_method = ?")
            args.add(it)
        }
        if (f.returnsOverSale) {
            // **مرتجع بزيادة عن المباع**: مقارنة بإجمالي الفاتورة الأصلية — على مجموعة المرتجعات بس
            // (فهرس النوع بيضيّقها)، مش على الجدول كله.
            where.add("type IN ('sale_return','purchase_return') AND ref_invoice_id IS NOT NULL")
            where.add("COALESCE(total,0) > COALESCE((SELECT o.total FROM invoices o WHERE o.id = invoices.ref_invoice_id), 0)")
        }
        val q = f.query?.trim().orEmpty()
        if (q.isNotEmpty()) {
            // **بحث بالمبلغ أو التاريخ** (١ يناير ٢٠٢٧): اللي مكتوب رقم بيدور على الإجمالي كمان،
            // واللي شكله يوم بيدور على يوم القاهرة. البحث القديم (رقم الفاتورة/اسم الطرف) زي ما هو.
            val num = q.replace(",", "").toDoubleOrNull()
            val day = isoDayOrNull(q)
            if (day != null) {
                // **تاريخ**: مسار الفهرس لوحده. الـOR مع `number LIKE` كان بيمنع فهرس اليوم
                // فالحالة كانت ٤٣٤ مللي؛ ورقم فاتورة مش يوم، فمفيش داعي للـOR.
                where.add("cairo_day = ?")
                args.add(day)
            } else {
                // **بحث جوّاني** (`%q%`) — «حمد» بيلاقي «محمد». البادئة كانت بتسرّع بس بتغيّر
                // نتيجة البحث (مراجعة ١ يناير)، فالبحث رجع لشكله الصح، والسرعة بتتظبط بفهرس
                // trigram على `party_name` (شغل منفصل) مش بتغيير معنى البحث.
                val clause = StringBuilder("(number LIKE ? OR party_name LIKE ?")
                args.add("%$q%"); args.add("%$q%")
                if (num != null) {
                    clause.append(" OR ABS(COALESCE(total,0) - ?) < 0.005")
                    args.add(num)
                }
                clause.append(")")
                where.add(clause.toString())
            }
        }
        return where.joinToString(" AND ") to args
    }

    private fun invoiceOrder(sort: String): String = when (sort) {
        "date_asc" -> "created_at ASC, number_tail ASC, id ASC"
        "amount_desc" -> "total DESC, created_at DESC, id DESC"
        "amount_asc" -> "total ASC, created_at DESC, id DESC"
        "name_asc" -> "party_name ASC, created_at DESC, id DESC"
        "name_desc" -> "party_name DESC, created_at DESC, id DESC"
        "number_desc" -> "number_tail DESC, created_at DESC, id DESC"
        "number_asc" -> "number_tail ASC, created_at DESC, id DESC"
        else -> "created_at DESC, number_tail DESC, id DESC"
    }

    /** عدد نتايج الفلتر — عشان «المزيد» والعدّاد يبقوا على نفس الفلتر. */
    fun countInvoicesFiltered(f: InvoiceFilter): Int {
        val (where, args) = invoiceWhere(f)
        return (sql.query("SELECT COUNT(*) FROM invoices WHERE $where", args).firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
    }

    fun pageInvoicesFiltered(offset: Int, limit: Int, f: InvoiceFilter): List<InvoiceRow> {
        val (where, args) = invoiceWhere(f)
        args.add(limit); args.add(offset)
        return sql.query(
            "SELECT id, number, party_name, total, created_at, type, subtotal, lines_count, lines_sum FROM invoices " +
                "WHERE $where ORDER BY " + invoiceOrder(f.sort) + " LIMIT ? OFFSET ?",
            args,
        ).map {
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

    /**
     * **فواتير البيع بس** (آجل ونقدي) للاستعلام نفسه — مش فلتر بعد `LIMIT`.
     * قبل كده المنتقي كان بياخد ١٥ صف ويفلترهم في الكود، فلو الـ١٥ كانوا مرتجعات/مشتريات
     * القايمة تطلع فاضية وفيه فواتير بيع أقدم موجودة.
     */
    fun pageSaleInvoices(offset: Int, limit: Int, query: String? = null): List<InvoiceRow> {
        val q = query?.trim().orEmpty()
        val where = ArrayList<String>()
        val args = ArrayList<Any?>()
        where.add("type IN ('cash_sale','credit_sale')")
        where.add(companyClause())
        if (q.isNotEmpty()) {
            val tail = q.filter { it.isDigit() }
            if (tail.isNotEmpty() && q.all { it.isDigit() }) {
                val n = tail.toLong()
                where.add("(number_tail = ? OR number LIKE ?)")
                args.add(n); args.add("%" + tail + "%")
            } else {
                where.add("(party_name LIKE ? OR number LIKE ?)")
                args.add("%" + q + "%"); args.add("%" + q + "%")
            }
        }
        args.add(limit); args.add(offset)
        return sql.query(
            "SELECT id, number, party_name, total, created_at, type, subtotal, lines_count, lines_sum FROM invoices " +
                "WHERE " + where.joinToString(" AND ") + " ORDER BY created_at DESC, number_tail DESC, id DESC LIMIT ? OFFSET ?",
            args,
        ).map { it.toInvoiceRow() }
    }

    private fun List<Any?>.toInvoiceRow(): InvoiceRow = InvoiceRow(
        id = this[0] as? String ?: "",
        number = this[1] as? String ?: "",
        partyName = this[2] as? String ?: "",
        total = (this[3] as? Number)?.toDouble() ?: 0.0,
        createdAt = this[4] as? String ?: "",
        type = this[5] as? String ?: "",
        subtotal = (this[6] as? Number)?.toDouble() ?: 0.0,
        linesCount = (this[7] as? Number)?.toInt() ?: 0,
        linesSum = (this[8] as? Number)?.toDouble() ?: 0.0,
    )

    fun pageInvoices(offset: Int, limit: Int, query: String? = null): List<InvoiceRow> {
        val q = query?.trim().orEmpty()
        val rows = if (q.isEmpty()) {
            sql.query(
                "SELECT id, number, party_name, total, created_at, type, subtotal, lines_count, lines_sum FROM invoices " +
                    "WHERE " + companyClause() + repAnd() + " ORDER BY created_at DESC, number_tail DESC, id DESC LIMIT ? OFFSET ?",
                listOf(limit, offset),
            )
        } else {
            val tail = q.filter { it.isDigit() }
            if (tail.isNotEmpty() && q.all { it.isDigit() } && tail.length <= 7) {
                // **رقم فاتورة**: بادئة على آخر أرقام الرقم، كلها مدايات على فهرس `number_tail`
                // — قراءة واحدة على الفهرس، مش مسح مليون صف. «167» بيلاقي 167 و1671 و16716.
                val where = ArrayList<String>()
                val args = ArrayList<Any?>()
                var lo = tail.toLong()
                var span = 1L
                repeat(6) {
                    where.add("number_tail BETWEEN ? AND ?")
                    args.add(lo); args.add(lo + span - 1)
                    lo *= 10; span *= 10
                }
                args.add(limit); args.add(offset)
                sql.query(
                    "SELECT id, number, party_name, total, created_at, type, subtotal, lines_count, lines_sum FROM invoices " +
                        "WHERE (" + where.joinToString(" OR ") + ") AND " + companyClause() + repAnd() +
                        " ORDER BY created_at DESC, number_tail DESC, id DESC LIMIT ? OFFSET ?",
                    args,
                )
            } else {
                sql.query(
                    "SELECT id, number, party_name, total, created_at, type, subtotal, lines_count, lines_sum FROM invoices " +
                        "WHERE (number LIKE ? OR party_name LIKE ?) AND " + companyClause() + repAnd() + " " +
                        "ORDER BY created_at DESC, number_tail DESC, id DESC LIMIT ? OFFSET ?",
                    listOf("%$q%", "%$q%", limit, offset),
                )
            }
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

    /** إعدادات الجهاز (اسم المحل والتليفون من أول فتح) — محفوظة جوه القاعدة. */
    fun setting(key: String): String? = meta("set:$key")

    fun setSetting(key: String, value: String) {
        putMeta("set:$key", value)
    }

    /**
     * **إعدادات البرنامج** من جدول `settings` (مفتاح/قيمة) — رمز العملة وغيره.
     * مفيش قيمة = `null` (الشاشة بتعرض الافتراضي)، مش نص فاضي.
     */
    fun appSetting(key: String): String? =
        sql.query("SELECT value FROM settings WHERE key = ?", listOf(key))
            .firstOrNull()?.get(0)?.let { (it as? String)?.trim()?.ifEmpty { null } }

    fun setAppSetting(key: String, value: String) {
        sql.exec("INSERT OR REPLACE INTO settings(key, value) VALUES(?,?)", listOf(key, value))
    }

    /** **رمز العملة** المحفوظ في الإعدادات، أو `null` لو المستخدم ما اختارش (الافتراضي «ج.م»). */
    fun currencySymbol(): String? = appSetting(Currency.KEY)

    fun setCurrencySymbol(symbol: String) {
        setAppSetting(Currency.KEY, symbol.trim().ifEmpty { Currency.DEFAULT })
    }

    /**
     * **نسبة ضريبة القيمة المضافة للشركة** (٪) — رقم بيكتبه صاحب الحساب في الإعدادات،
     * مفيش رقم محفور في الكود. الافتراضي **صفر** لأي شركة موجودة أو جديدة (يعني مطفية،
     * ومفيش سطر ضريبة في أي مستند).
     */
    fun taxRate(): Double = parseTaxRate(appSetting("tax_rate"))

    /** حفظ النسبة. الفواتير المحفوظة قبل كده ما بتتغيّرش: ضريبة كل مستند محفوظة عليه بنسبته. */
    fun setTaxRate(rate: Double) {
        setAppSetting("tax_rate", taxRateText(rate))
        mirrorSettings()
    }

    /** **نسبة الضريبة المحفوظة على مستند** — المرتجع بيرجّع ضريبته بيها مش بنسبة الشركة النهاردة. */
    fun invoiceTaxRate(id: String): Double =
        Money.round2(
            (sql.query("SELECT COALESCE(tax_rate,0) FROM invoices WHERE id = ? LIMIT 1", listOf(id))
                .firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0,
        )

    /**
     * **الإعدادات بتلف مع النسخة الاحتياطية**: بتتكتب في `_meta.settings` (اللي بيتصدّر ويتقرأ
     * زي ما هو)، وجدول `settings` نفسه بيتقرأ على الجهاز.
     */
    private fun mirrorSettings() {
        val raw = meta("_meta")
        val m = try { if (raw.isNullOrBlank()) JSONObject() else JSONObject(raw) } catch (e: Exception) { JSONObject() }
        val s = try { m.optJSONObject("settings") ?: JSONObject() } catch (e: Exception) { JSONObject() }
        s.put("tax_rate", taxRate())
        m.put("settings", s)
        putMeta("_meta", m.toString())
    }

    /** بعد الاستيراد: النسبة اللي في الملف هي اللي تشتغل (الشركة اللي عملت النسخة). */
    private fun restoreSettings() {
        if (tableOrder().contains("settings")) {
            // النسخة الجديدة تحمل كل صفوف الإعدادات. استبدل الجدول بها بالكامل حتى لا يبقى
            // مفتاح قديم على الجهاز غير موجود في الملف المستعاد.
            sql.exec("DELETE FROM settings")
            for (r in sql.query("SELECT data FROM chunks WHERE tbl = 'settings' ORDER BY seq")) {
                val compressed = r.firstOrNull() as? ByteArray ?: continue
                val text = try {
                    GZIPInputStream(compressed.inputStream(), 1 shl 15).use { it.readBytes().toString(Charsets.UTF_8) }
                } catch (e: Throwable) {
                    throw IllegalStateException("ملف الإعدادات في النسخة تالف", e)
                }
                val rows = try { JSONArray("[$text]") } catch (e: Throwable) {
                    throw IllegalStateException("صفوف الإعدادات في النسخة تالفة", e)
                }
                for (i in 0 until rows.length()) {
                    val row = rows.optJSONObject(i) ?: throw IllegalStateException("صف إعدادات غير صالح في النسخة")
                    val key = str(row, "key")?.takeIf { it.isNotBlank() } ?: continue
                    val value = if (row.has("value") && !row.isNull("value")) row.optString("value") else null
                    sql.exec("INSERT OR REPLACE INTO settings(key, value) VALUES(?,?)", listOf(key, value))
                }
            }
            return
        }
        // نسخ أقدم ما كانش فيها جدول settings داخل الملف؛ فضل دعم ضريبة الشركة القديمة.
        val raw = meta("_meta") ?: return
        val m = try { JSONObject(raw) } catch (e: Exception) { return }
        val s = m.optJSONObject("settings") ?: return
        if (s.has("tax_rate") && !s.isNull("tax_rate")) {
            setAppSetting("tax_rate", taxRateText(s.optDouble("tax_rate", 0.0)))
        }
    }

    /** بيانات SharedPreferences غير المرتبطة بترخيص الجهاز، محفوظة كجزء من `_meta`. */
    fun setBackupAppSettings(value: JSONObject) {
        val raw = meta("_meta")
        val m = try { if (raw.isNullOrBlank()) JSONObject() else JSONObject(raw) } catch (e: Exception) { JSONObject() }
        m.put("app_settings", value)
        putMeta("_meta", m.toString())
    }

    fun backupAppSettings(): JSONObject? {
        val raw = meta("_meta") ?: return null
        return try { JSONObject(raw).optJSONObject("app_settings") } catch (e: Exception) { null }
    }

    /** قراءة خام للتفريغ والفحص الخارجي (مش للشاشات). */
    fun dumpQuery(query: String, args: List<Any?> = emptyList()): List<List<Any?>> = sql.query(query, args)


    // ---------------------------------------------------------------- المصروفات

    /**
     * **المصروف**: بند ومبلغ ويوم وملاحظة. مش مستند ولا سند — ما بيحرّكش رصيد أي طرف،
     * وبيدخل في مكان واحد بس: سطر «المصروفات» في تقرير صافي الربح.
     */
    data class ExpenseRow(
        val id: String,
        val description: String,
        val category: String,
        val amount: Double,
        /** يوم القاهرة `YYYY-MM-DD` — نفس مفتاح الفترة اللي كل التقارير بتقرا بيه. */
        val day: String,
        val createdAt: String,
    )

    /** مصروفات الفترة، الأحدث الأول. */
    fun expenses(fromDay: String, toDay: String, limit: Int = 500): List<ExpenseRow> = sql.query(
        """SELECT id, COALESCE(description,''), COALESCE(category,''), COALESCE(amount,0),
                  COALESCE(cairo_day,''), COALESCE(created_at,'')
           FROM expenses WHERE cairo_day >= ? AND cairo_day <= ? AND """ + companyClause() + """
           ORDER BY cairo_day DESC, created_ms DESC LIMIT ?""",
        listOf(fromDay, toDay, limit),
    ).map {
        ExpenseRow(
            id = it[0] as String,
            description = it[1] as? String ?: "",
            category = it[2] as? String ?: "",
            amount = Money.round2((it[3] as? Number)?.toDouble() ?: 0.0),
            day = it[4] as? String ?: "",
            createdAt = it[5] as? String ?: "",
        )
    }

    /** مجموع المصروفات في الفترة — الرقم اللي بيدخل في صافي الربح. */
    fun expenseTotal(fromDay: String, toDay: String): Double =
        Money.round2(
            (sql.query(
                "SELECT COALESCE(SUM(amount),0) FROM expenses WHERE cairo_day >= ? AND cairo_day <= ? AND " + companyClause(),
                listOf(fromDay, toDay),
            ).firstOrNull()?.get(0) as? Number)?.toDouble() ?: 0.0
        )

    /**
     * **حفظ مصروف**: الصف بيتكتب في ملف النسخة (القطع) وفي الجدول المقروء مع بعض، عشان يطلع
     * مع النسخة الاحتياطية ويرجع بيها زي أي مستند — من غير إعادة حساب أي رصيد (المصروف
     * ما بيلمسش طرف).
     */
    fun saveExpense(
        description: String,
        category: String,
        amount: Double,
        day: String,
        id: String = java.util.UUID.randomUUID().toString(),
    ): String {
        val cleanDay = cairoDay(day)
        val row = JSONObject()
        row.put("id", id)
        row.put("description", description.trim())
        row.put("category", category.trim())
        row.put("amount", Money.round2(amount))
        row.put("created_at", cleanDay)
        row.put("created_by", "local")
        sql.transaction {
            appendRow("expenses", row)
            projectExpense(row, id)
        }
        return id
    }

    /** حذف مصروف — الصف بيتشال من الملف ومن الجدول، ومفيش رقم تاني بيتغيّر. */
    fun deleteExpense(id: String): Boolean {
        val exists = sql.query("SELECT 1 FROM expenses WHERE id = ? LIMIT 1", listOf(id)).isNotEmpty()
        if (!exists) return false
        sql.transaction {
            val seq = chunkOf("expenses", id)
            if (seq != null) rewriteRows("expenses", { it.optString("id") == id }, emptyList(), setOf(seq))
            sql.exec("DELETE FROM expenses WHERE id = ?", listOf(id))
        }
        return true
    }

    /** بنود المصروفات اللي المستخدم كتبها — قابلة للتعديل: أي بند جديد بيتضاف للقايمة. */
    fun expenseCategories(): List<String> =
        (appSetting(CATEGORY_KEY) ?: "")
            .split('\n')
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .ifEmpty { DEFAULT_CATEGORIES }

    fun addExpenseCategory(name: String) {
        val clean = name.trim()
        if (clean.isEmpty()) return
        val list = expenseCategories().toMutableList()
        if (list.any { it == clean }) return
        list.add(clean)
        setAppSetting(CATEGORY_KEY, list.joinToString("\n"))
    }

    /**
     * **قراءة فقط لملفات التقارير في نفس الوحدة**: التقارير بتقرا من نفس الجداول اللي كل
     * شاشة بتقرا منها، ومش بتكتب أي رقم. (مش للشاشات — للتقارير جوه `core`.)
     */
    internal fun reportRows(query: String, args: List<Any?> = emptyList()): List<List<Any?>> =
        sql.query(query, args)

    /**
     * **هل الفاتورة شايلة مندوب؟** (`invoices.rep_id` جاي في PR #547). لو العمود لسه مش موجود،
     * تقرير «المبيعات حسب مندوب المبيعات» بيقول كده بدل ما يطلّع رقم مخترع.
     */
    fun hasRepColumn(): Boolean = sql.query("PRAGMA table_info(invoices)")
        .any { (it.getOrNull(1) as? String) == "rep_id" }


    /**
     * **ضمّ جداول جديدة لترتيب ملف النسخة الاحتياطية** — للشاشات اللي ليها جداول لوحدها
     * (شيكات · عهدة · زيارات · مخازن). بيضيف بس، وعمره ما بيشيل جدول ولا بيعيد ترتيب الموجود.
     */
    fun ensureTablesInExportOrder(vararg tables: String) {
        // **قاعدة لسه ما استوردتش ملف**: `table_order` مش مكتوب، فالترتيب بيتاخد من الجداول
        // اللي فعلاً في القطع — وإلا أي جدول تاني (فواتير · سندات · أصناف) كان هيغيب عن التصدير.
        val current = tableOrder()
        val order = if (current.isNotEmpty()) {
            current.toMutableList()
        } else {
            sql.query("SELECT DISTINCT tbl FROM chunks ORDER BY tbl")
                .mapNotNull { it.firstOrNull() as? String }.toMutableList()
        }
        var changed = false
        for (t in tables) if (!order.contains(t)) {
            order.add(t)
            changed = true
        }
        if (changed) putMeta("table_order", JSONArray(order).toString())
    }
    /**
     * **جداول الشاشات الأربعة بتتزامن مع القاعدة نفسها** (شيكات · عهدة · زيارات · مخازن):
     * الجداول بتتبني لو مش موجودة، وصفوفها بتتقرا من `chunks` — عشان العدّاد والنسخة
     * الاحتياطية يشوفوها من غير ما حد يفتح شاشة.
     */
    fun syncSideProjections() {
        ChequeStore(sql, this).sync()
        CustodyStore(sql, this).sync()
        VisitStore(sql, this).sync()
        WarehouseStore(sql, this).sync()
    }

    private fun tableOrder(): List<String> {
        val raw = meta("table_order") ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            (0 until arr.length()).map { arr.getString(it) }
        } catch (e: Exception) {
            emptyList()
        }
    }

    // ---------------------------------------------------------------- نطاق المندوب

    /** **نطاق المندوب** (عيب ١١): القوايم والعدّادات بتفلتر بمندوب المستخدم الحالي. */
    var repScope: RepScope = RepScope(false, null)

    private fun repClause(column: String = "rep_id"): String? {
        if (!repScope.filtering) return null
        val me = (repScope.userId ?: "").replace("'", "''")
        return "(" + column + " IS NULL OR " + column + " = '' OR " + column + " = '" + me + "')"
    }

    private fun repAnd(): String = repClause()?.let { " AND " + it } ?: ""
    // ---------------------------------------------------------------- الشركات

    /** **الشركة النشطة** — محفوظة بره القاعدة (SharedPreferences في `AndroidDb`)، وبتفضل بعد
     * القفل وإعادة التشغيل، **وما بتتغيّرش بالنسخة الاحتياطية** (قرار مينا ١ يناير ٢٠٢٧). */
    var activeCompanyId: String = DEFAULT_COMPANY_ID

    /** بيتنادى لما الشركة النشطة تتغيّر — `AndroidDb` بيكتبها في التفضيلات. */
    var onCompanyChanged: ((String) -> Unit)? = null

    fun companyId(): String = activeCompanyId

    fun companies(): List<Company> = sql.query(
        "SELECT id, COALESCE(name,''), COALESCE(address,''), COALESCE(phone,'') FROM companies ORDER BY created_ms, id",
    ).map { Company(it[0] as String, it[1] as String? ?: "", it[2] as String? ?: "", it[3] as String? ?: "") }

    /** **تبديل الشركة** — المالك والمدير بس، والشركة لازم تكون موجودة. */
    fun setCompany(actor: Role, id: String): String? {
        if (!capabilities(actor).manageCompany) return "الشركات لصاحب الحساب والمدير بس."
        if (companies().none { it.id == id }) return "الشركة مش موجودة."
        activeCompanyId = id
        putMeta("active_company", id)
        onCompanyChanged?.invoke(id)
        return null
    }

    /** **إضافة شركة** — بتبدأ فاضية وترقيمها من ١. */
    fun addCompany(actor: Role, name: String, address: String, phone: String): Pair<String?, String?> {
        if (!capabilities(actor).manageCompany) return "الشركات لصاحب الحساب والمدير بس." to null
        val clean = name.trim()
        if (clean.isEmpty()) return "اكتب اسم الشركة." to null
        if (companies().any { it.name.trim() == clean }) return "فيه شركة بنفس الاسم." to null
        val id = "co-" + java.util.UUID.randomUUID().toString()
        sql.exec(
            "INSERT INTO companies(id, name, address, phone, created_ms) VALUES(?,?,?,?,?)",
            listOf(id, clean, address.trim(), phone.trim(), System.currentTimeMillis()),
        )
        logAdd("company-$id", "company", "إضافة", "شركة", null, clean)
        return null to id
    }

    /** **حذف شركة** — ممنوع لو عليها أي مستند أو طرف أو صنف، والأخيرة ما بتتشالش. */
    fun removeCompany(actor: Role, id: String): String? {
        if (!capabilities(actor).manageCompany) return "الشركات لصاحب الحساب والمدير بس."
        if (companies().none { it.id == id }) return "الشركة مش موجودة."
        if (companies().size <= 1) return "ما ينفعش تشيل الشركة الوحيدة."
        for ((table, label) in listOf(
            "invoices" to "مستندات", "payments" to "سندات", "parties" to "أطراف",
            "products" to "أصناف", "expenses" to "مصروفات", "cheques" to "شيكات",
        )) {
            val n = try {
                (sql.query("SELECT COUNT(*) FROM $table WHERE company_id = ?", listOf(id))
                    .firstOrNull()?.get(0) as? Number)?.toInt() ?: 0
            } catch (e: Throwable) { 0 }
            if (n > 0) return "الشركة عليها $n $label — ما ينفعش تتشال."
        }
        sql.transaction {
            for (t in listOf("invoices", "payments", "parties", "customers", "suppliers", "products",
                "price_lists", "expenses", "cheques", "custody", "stock_movements", "activity_log")) {
                try { sql.exec("DELETE FROM $t WHERE company_id = ?", listOf(id)) } catch (ignored: Throwable) {}
            }
            sql.exec("DELETE FROM companies WHERE id = ?", listOf(id))
            sql.exec("DELETE FROM meta WHERE key = ?", listOf("doc_counter:" + id))
        }
        if (activeCompanyId == id) {
            activeCompanyId = DEFAULT_COMPANY_ID
            onCompanyChanged?.invoke(DEFAULT_COMPANY_ID)
        }
        return null
    }

    /**
     * **شرط الشركة النشطة** لكل استعلام قايمة/عدّ/جمع (قرار مينا ١ يناير ٢٠٢٧):
     * الشركة بتتفلتر **قبل** الجمع مش بعده، وإلا إجمالي شركة يبقى فيه فلوس شركة تانية.
     * القيمة نص مولّد من البرنامج (مش من المستخدم) وبتتهرّب عشان ما تكسرش الاستعلام.
     */
    private fun companyClause(alias: String = ""): String {
        val col = if (alias.isEmpty()) "company_id" else alias + ".company_id"
        // **مساواة مباشرة مش `COALESCE`** (مراجعة ١ يناير): الـ`COALESCE` على العمود بيلغي فهرس
        // `i_inv_company`، فعدّ الفواتير راح من ٥ مللي لـ٦٥ مللي على ٣٠٠ ألف مستند (وعلى تليفون
        // ممكن يعدّي الثانية في كل فتحة قايمة). الصفوف القديمة بتتعبّى في `backfillCompanyIds`.
        return col + " = '" + companyId().replace("'", "''") + "'"
    }

    /**
     * **تعبئة `kept` الفاضي بـ١** — مرة واحدة (علامة `kept_backfill`).
     * الفلتر بقى `kept = 1` مساواة مباشرة عشان يستخدم الفهرس، فالصف اللي `kept` بتاعه `NULL`
     * كان هيختفي من القوايم والعدّادات. الصفوف اللي `kept = 0` (نسخ مكررة) ما بتتلمسش.
     */
    private fun backfillKept() {
        if (meta("kept_backfill") == "1") return
        try {
            sql.exec("UPDATE invoices SET kept = 1 WHERE kept IS NULL")
            putMeta("kept_backfill", "1")
        } catch (ignored: Throwable) {
        }
    }

    /**
     * **تعبئة `company_id` الفاضي بشركة `main`** — مرة واحدة (علامة `company_backfill`).
     * من غيرها الصفوف القديمة كانت هتختفي بعد ما الفلتر بقى مساواة مباشرة.
     */
    private fun backfillCompanyIds() {
        if (meta("company_backfill") == "1") return
        val tables = listOf(
            "invoices", "invoice_items", "payments", "parties", "products", "price_lists",
            "price_list_prices", "expenses", "cheques", "stock_movements", "activity_log", "vouchers",
        )
        for (tbl in tables) {
            try {
                val cols = sql.query("PRAGMA table_info(" + tbl + ")").mapNotNull { it.getOrNull(1) as? String }
                if (!cols.contains("company_id")) continue
                sql.exec(
                    "UPDATE " + tbl + " SET company_id = ? WHERE company_id IS NULL OR TRIM(company_id) = ''",
                    listOf(DEFAULT_COMPANY_ID),
                )
            } catch (ignored: Throwable) {
            }
        }
        try { putMeta("company_backfill", "1") } catch (ignored: Throwable) {}
    }

    /** **ختم الشركة على صف اتكتب**: بيحترم `company_id` الجاي من الملف، وبيختم بالشركة النشطة
     * لو الصف مالوش شركة. */
    private fun stampCompany(table: String, id: String?) {
        if (id == null) return
        try {
            sql.exec(
                "UPDATE " + table + " SET company_id = ? WHERE id = ? AND (company_id IS NULL OR company_id = '' OR company_id = 'main')",
                listOf(companyId(), id),
            )
        } catch (ignored: Throwable) {
        }
    }

    /**
     * **ترحيل عدّاد الترقيم لشركة `main`** (١ يناير ٢٠٢٧).
     *
     * المفتاح بقى `doc_counter:<company>`. من غير النسخة دي، شركة `main` بتبدأ من
     * `MAX(number_tail)` — ولو آخر فاتورة اتحذفت، الرقم اللي بعدها بيرجع للي اتحذف، وده
     * بالظبط اللي العدّاد موجود عشانه. العدّاد القديم (`doc_counter`) بيتنسخ مرة واحدة بس،
     * وما بنكتبش فوق عدّاد موجود.
     */
    private fun migrateDocCounter() {
        try {
            val current = meta("doc_counter:" + DEFAULT_COMPANY_ID)
            if (!current.isNullOrBlank()) return
            val legacy = meta("doc_counter")
            if (legacy.isNullOrBlank()) return
            putMeta("doc_counter:" + DEFAULT_COMPANY_ID, legacy)
        } catch (ignored: Throwable) {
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
/**
 * **شكل التاريخ اللي على ورق مينا**: يوم-شهر-سنة (١٦-١٢-٢٠٢٦)، من يوم القاهرة نفسه.
 * كل مخرج (الورق · المشاركة · الشاشة · القايمة) بيمر من هنا، فمافيش شكلين لنفس اليوم.
 */
/**
 * **نفس شكل `dateText` من يوم ISO جاهز** (ob-109): من غير أي تحليل تاريخ.
 * الكشف كان بيحسب يوم القاهرة مرتين لكل صف (`cairoDay` + `dateText` اللي بتناديها تاني) —
 * وده كان ٩٦٪ من زمن كشف ٦٦٦٧ مستند. العمود `cairo_day` موجود، فبنقراه بدل ما نحسبه.
 */
fun dateTextFromDay(day: String): String {
    if (day.length != 10) return day
    return "\u2066" + day.substring(8, 10) + "-" + day.substring(5, 7) + "-" + day.substring(0, 4) + "\u2069"
}

fun dateText(value: String?): String {
    val d = cairoDay(value)
    if (d.length != 10) return d
    // **عزل الاتجاه**: «26-12-2026» في نص عربي بيتقلب «2026-12-26» من غير عزل LTR (U+2066/U+2069).
    return "\u2066" + d.substring(8, 10) + "-" + d.substring(5, 7) + "-" + d.substring(0, 4) + "\u2069"
}

/**
 * **تاريخ مقروء للكلام**: «28 ديسمبر 2026» — يوم وشهر بالاسم وسنة.
 * الورق والتقارير لسه بصيغة مينا المعتمدة (يوم-شهر-سنة)؛ دي للجُمل والبطاقات.
 */
fun readableDate(value: String?): String {
    val day = cairoDay(value)
    if (day.length != 10) return day
    val months = listOf(
        "يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو",
        "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر",
    )
    val month = day.substring(5, 7).toIntOrNull() ?: return day
    if (month !in 1..12) return day
    return "\u2066" + day.substring(8, 10).toInt() + "\u2069 " + months[month - 1] + " \u2066" + day.substring(0, 4) + "\u2069"
}

// **الريجيكس مرة واحدة مش لكل صف** (١ يناير ٢٠٢٧): `cairoDay` بتتنادى لكل سطر في الكشف
// والقوايم والتقارير، وكانت بتبني `Regex` مرتين في كل نداء — ١٣٢٥ صف = ٢٦٥٠ بناء ريجيكس.
private val CAIRO_ISO_DAY = Regex("^\\d{4}-\\d{2}-\\d{2}$")
private val CAIRO_EPOCH_MS = Regex("^\\d{9,14}(\\.\\d+)?$")

private val CAIRO_DAY_TEXT = Regex("^(\\d{1,2})[-/](\\d{1,2})[-/](\\d{4})$")

/** يوم القاهرة (`yyyy-MM-dd`) من نص المستخدم: ٢٠٢٦-١٢-٢٨ · ٢٨-١٢-٢٠٢٦ · ٢٨/١٢/٢٠٢٦ — وإلا null. */
fun isoDayOrNull(q: String?): String? {
    val t = q?.trim().orEmpty()
    if (t.isEmpty()) return null
    if (CAIRO_ISO_DAY.matches(t)) return t
    val m = CAIRO_DAY_TEXT.find(t) ?: return null
    val d = m.groupValues[1].padStart(2, '0')
    val mo = m.groupValues[2].padStart(2, '0')
    val y = m.groupValues[3]
    return y + "-" + mo + "-" + d
}

fun cairoDay(value: String?): String {
    if (value.isNullOrBlank()) return ""
    val s = value.trim()
    // **يوم ISO مجرّد** (زي «2026-12-26») هو يوم القاهرة بنفسه — من غير كده بيرجع فاضي
    // وكل تاريخ في التقارير بيطلع مقطوع.
    if (CAIRO_ISO_DAY.matches(s)) return s
    return try {
        val instant: Instant = if (CAIRO_EPOCH_MS.matches(s)) {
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

/** مللي ثانية من نص ISO (بيتعامل مع +00:00 وZ)، أو null لو مش تاريخ. */
fun epochMs(value: String?): Long? {
    if (value.isNullOrBlank()) return null
    val s = value.trim()
    return try {
        when {
            Regex("^\\d{9,14}$").matches(s) -> s.toLong()
            else -> {
                val iso = s.replace(' ', 'T')
                try {
                    Instant.parse(iso).toEpochMilli()
                } catch (e: Exception) {
                    try {
                        OffsetDateTime.parse(iso).toInstant().toEpochMilli()
                    } catch (e2: Exception) {
                        LocalDateTime.parse(iso).atZone(BackupStore.CAIRO).toInstant().toEpochMilli()
                    }
                }
            }
        }
    } catch (e: Exception) {
        null
    }
}

fun fmt(v: Double): String {
    val rounded = Math.round(v * 100.0) / 100.0
    return if (rounded == Math.floor(rounded)) rounded.toLong().toString() else rounded.toString()
}

/**
 * **الضريبة مش إيراد** (نفس `taxOnInvoice` في الويب): بتتشال من الربح، وبتفضل جوه «المبيعات».
 * بتتقرا من أسطر الإضافات المسماة «ضريبة» أو «tax».
 *
 * دي فواتير **قديمة** كانت الضريبة فيها سطر إضافة. الفواتير الجديدة (من ١ يناير ٢٠٢٧) بتحفظ
 * ضريبتها في عمودها (`tax_amount`) والربح ما بيدخلهاش — فالدالة دي بترجع صفر عليها ومفيش ازدواج.
 */
/**
 * **ضريبة المستند من مصدرها الصح** (عيب ١٦، ٢ يناير ٢٠٢٧).
 *
 * الفواتير اللي بتتعمل في البرنامج الجديد بتحفظ ضريبتها في عمودها (`tax_amount`)، ومفيش عندها
 * سطر إضافة اسمه «ضريبة». الدالة القديمة ([taxOnInvoice]) كانت بتقرا سطور الإضافات بس، فكانت
 * بترجّع **صفر** على كل فاتورة جديدة — وتقرير الضريبة يقول صفر والربح يطلع أعلى بقيمة الضريبة.
 *
 * القاعدة: **العمود الأول**، وسطور الإضافات **fallback** للفواتير القديمة المستوردة.
 */
fun taxOfDocument(taxAmount: Double?, extrasRaw: String?): Double {
    val stored = taxAmount ?: 0.0
    if (stored > 0.004) return Money.round2(stored)
    return taxOnInvoice(extrasRaw ?: "")
}

fun taxOnInvoice(extrasRaw: String): Double {
    if (extrasRaw.isBlank()) return 0.0
    var sum = 0.0
    try {
        val arr = JSONArray(extrasRaw)
        for (i in 0 until arr.length()) {
            val o = arr.optJSONObject(i) ?: continue
            val name = o.optString("name", "").lowercase()
            if (!name.contains("ضريبة") && !name.contains("tax")) continue
            sum += o.optDouble("amount", 0.0)
        }
    } catch (e: Throwable) {
        return 0.0
    }
    return Money.round2(sum)
}

/**
 * **نص نسبة الضريبة بعد التوحيد**: أرقام عربية أو هندية أو غربية، والفاصلة العشرية «٫» أو «،»
 * أو «,» كلها بتتحول نقطة. بيرجع `null` لو فيه حاجة غير أرقام — عشان الشاشة تقول «اكتب نسبة»
 * بدل ما تفهمها صفر وتطفي الضريبة بالغلط.
 */
fun normalizeTaxRateText(text: String?): String? {
    if (text.isNullOrBlank()) return null
    val sb = StringBuilder()
    var dot = false
    for (raw in text.trim()) {
        val ch = when {
            raw in '٠'..'٩' -> '0' + (raw - '٠')
            raw in '۰'..'۹' -> '0' + (raw - '۰')
            raw == '٫' || raw == '،' || raw == ',' || raw == '\u066C' -> '.'
            else -> raw
        }
        when {
            ch.isDigit() -> sb.append(ch)
            ch == ' ' || ch == '\u00A0' -> {}
            ch == '.' -> {
                if (dot) return null
                dot = true
                sb.append('.')
            }
            else -> return null
        }
    }
    val s = sb.toString()
    if (s.isEmpty() || s == ".") return null
    return s
}

/** نسبة الضريبة كرقم — أي نص مش رقم أو أقل من أو يساوي صفر = مطفية (صفر). */
fun parseTaxRate(text: String?): Double {
    val v = normalizeTaxRateText(text)?.toDoubleOrNull() ?: return 0.0
    if (v.isNaN() || v.isInfinite() || v <= 0.0) return 0.0
    return Money.round2(v)
}

/** النسبة زي ما بتتكتب: ١٤ مش ١٤٫٠. */
fun taxRateText(rate: Double): String = fmt(Money.round2(rate))
