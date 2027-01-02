package com.almandoub.nativeapp.backup

import com.almandoub.nativeapp.JsonIn
import com.almandoub.nativeapp.Sql
import org.json.JSONObject
import java.io.InputStream
import java.io.InputStreamReader
import java.security.MessageDigest
import java.util.Locale
import java.util.zip.GZIPInputStream

/**
 * أرقام النسخة الاحتياطية: عدد الصفوف ومجموع أعمدة الفلوس لكل جدول.
 *
 * «النسخة شكلها تمام» مش تحقق. التحقق إن الأعداد والمجاميع في الملف تطابق اللي على الجهاز —
 * والملف شايل أرقامه مكتوبة جواه (`_manifest`) عشان أي ملف ناقص يبان **قبل** ما يمسح حاجة.
 * الأعمدة هنا هي نفسها في `src/lib/backup-numbers.ts` في الويب، بزيادة اللي اتصلح بعد ٢٧ ديسمبر:
 * `stock_movements.qty` (الصفوف بتتكتب بـ`qty` مش `delta`)، وتكلفة وأسعار الأصناف، والرصيد
 * الافتتاحي وحد الائتمان — كلهم كانوا بره التحقق، فملف بيصفّرهم كان بيعدّي «مطابق».
 */
object BackupNumbers {

    /** الأعمدة اللي مجموعها بيفرق: فلوس وكميات وتكلفة. مش أي عمود رقمي. */
    val MONEY_COLUMNS: Map<String, List<String>> = mapOf(
        "invoices" to listOf("total", "paid_amount", "subtotal", "discount", "extra_total", "refund_cash"),
        "invoice_items" to listOf("total", "price", "unit_cost", "qty"),
        "payments" to listOf("amount"),
        "expenses" to listOf("amount"),
        "quotations" to listOf("total"),
        "cheques" to listOf("amount"),
        "rep_advances" to listOf("amount"),
        "orders" to listOf("total"),
        // **كمية التحويل**: التحويل مش فلوس، بس كميته بتفرق — لو رجعت ناقصة يبان.
        "stock_transfers" to listOf("qty"),
        // الحركة بتتكتب بعمود qty؛ delta لملفات قديمة. الاتنين بيتجمعوا.
        "stock_movements" to listOf("qty", "delta"),
        "product_stock" to listOf("qty"),
        "products" to listOf("qty", "cost_price", "sale_price"),
        "customers" to listOf("opening_balance", "credit_limit"),
        "suppliers" to listOf("opening_balance"),
    )

    /**
     * الجداول اللي القاعدة الـnative بتخزّنها في جدول مقروء. الباقي (مصاريف، شيكات، عروض أسعار…)
     * بيتحفظ في القطع الأصلية ويرجع بالملف زي ما هو، بس مالوش جدول نقرا منه — فمقارنته بالجهاز
     * بتبقى «صفر» وهي موجودة، وده مش فرق.
     */
    val PROJECTED_TABLES: Set<String> = setOf(
        "invoices", "invoice_items", "payments", "customers", "suppliers",
        // **الشركات** (١ يناير ٢٠٢٧): بتتصدّر وبتترجع، فلازم تتحسب في التحقق — نسخة من غيرها ناقصة.
        "companies",
        "products", "stock_movements", "price_lists", "price_list_prices",
        // **المصروفات بقت مقروءة** (جدول `expenses`)، فبتتدخل في التحقق: لو ملف فيه مصاريف
        // رجعت على الجهاز من غيرها، التحذير بيطلع — وده اللي التحقق موجود عشانه.
        "expenses",
        // **الشاشات الأربعة بقت مقروءة** (شيكات · عهدة · زيارات · مخازن · تحويلات): صف لكل صف
        // في الملف، فعددهم ومجموع فلوسهم بيتقارنوا زي الفواتير.
        // `product_stock` مش هنا **بقصد**: مفتاحه (صنف + مخزن)، وملف الويب ممكن يكون فيه أكتر من
        // صف لنفس الاتنين — فعدّه هيطلع فرق وهمي. الرصيد نفسه لسه بيتحفظ ويرجع بالملف زي ما هو.
        "cheques", "rep_advances", "customer_visits", "warehouses", "stock_transfers", "settings",
        // **قايمة صور المستندات** (١ يناير ٢٠٢٧): الملف شايل القايمة بس (الصور ملفات على القرص)،
        // وعدّها بيتقارن زي أي جدول — عشان استعادة بلا قايمة صور تبان، مش تعدّي «مطابق».
        "doc_photos",
        // **الفريق والوظائف والصلاحيات والرسائل والسجل** (١ يناير ٢٠٢٧): كانوا بيتكتبوا في القاعدة
        // ومش بيتصدّروا، والتحقق كان يقول «✓ مطابق» وهو ناقص. أعدادهم بتتقارن زي أي جدول.
        "roles", "members", "permissions", "scheduled_messages", "activity_log",
    )

    /** جداول اتضافت للتصدير بعد ما كان فيه ملفات — ملف قديم مش فيه الجدول مش «ناقص». */
    private val ADDED_TABLES: Set<String> = setOf("roles", "members", "permissions", "scheduled_messages", "activity_log")

    private const val EPS = 0.004

    data class Numbers(
        val rows: Map<String, Int>,
        val money: Map<String, Double>,
        /** بصمة key/value لإعدادات الشركة حتى اختلاف قيمة بنفس عدد الصفوف ما يعديش كنسخة سليمة. */
        val checksums: Map<String, String> = emptyMap(),
    ) {
        val totalRows: Int get() = rows.values.sum()

        fun count(table: String): Int = rows[table] ?: 0

        fun sum(key: String): Double = money[key] ?: 0.0

        /** أعمدة جدول واحد بمجاميعها، بالترتيب اللي في [MONEY_COLUMNS]. */
        fun columnsOf(table: String): List<Pair<String, Double>> =
            (MONEY_COLUMNS[table] ?: emptyList())
                .map { it to (money["$table.$it"] ?: 0.0) }

        /** كل الجداول اللي في الأرقام (اللي ليها صفوف أو مجاميع). */
        fun tables(): List<String> =
            (rows.keys + money.keys.map { it.substringBefore('.') } + checksums.keys).distinct().sorted()

        /**
         * **بصمة الأرقام**: نص واحد ثابت بيتحسب من الأعداد والمجاميع. الملف بيشيلها، والجهاز
         * بيحسبها تاني بعد الاستعادة — لو اختلفت يبقى فيه فرق، من غير ما نحمّل الملف كله.
         */
        fun fingerprint(): String {
            val sb = StringBuilder()
            for (t in rows.keys.sorted()) sb.append(t).append('=').append(rows[t]).append('\n')
            for (k in money.keys.sorted()) sb.append(k).append('=').append(money[k]?.let { fmt(it) }).append('\n')
            for (k in checksums.keys.sorted()) sb.append(k).append(".sha256=").append(checksums[k]).append('\n')
            return sha256(sb.toString())
        }

        fun toJson(): JSONObject {
            val r = JSONObject()
            for (t in rows.keys.sorted()) r.put(t, rows[t])
            val m = JSONObject()
            for (k in money.keys.sorted()) m.put(k, money[k])
            val c = JSONObject()
            for (k in checksums.keys.sorted()) c.put(k, checksums[k])
            return JSONObject().put("rows", r).put("money", m).put("checksums", c)
        }

        companion object {
            fun fromJson(o: JSONObject?): Numbers {
                if (o == null) return Numbers(emptyMap(), emptyMap())
                val rows = LinkedHashMap<String, Int>()
                val money = LinkedHashMap<String, Double>()
                val r = o.optJSONObject("rows")
                if (r != null) for (k in r.keys()) rows[k] = r.optInt(k, 0)
                val m = o.optJSONObject("money")
                if (m != null) for (k in m.keys()) money[k] = m.optDouble(k, 0.0)
                val checksums = LinkedHashMap<String, String>()
                val c = o.optJSONObject("checksums")
                if (c != null) for (k in c.keys()) {
                    val value = c.optString(k, "")
                    if (value.isNotEmpty()) checksums[k] = value
                }
                return Numbers(rows, money, checksums)
            }
        }
    }

    /**
     * **أرقام ملف النسخة** — قراءة واحدة من غير تحميل الملف في الرام.
     * [onMeta] بتتنادى على `_meta` و`_manifest` و`_pending` (اللي مش جداول) عشان اللي بيقرا
     * يستخدمها في نفس الفتحة بدل ما يقرا الملف مرتين.
     */
    fun fromStream(
        input: InputStream,
        /**
         * **سقف حجم الملف بعد فك الضغط** (١ يناير ٢٠٢٧): ملف gzip صغير (١ ميجا) بيفك لجيجابايتات،
         * وده بيوقّف التليفون ويملّي الرام قبل أي رسالة خطأ. العدّاد بيقطع القراءة أول ما تعدّي.
         */
        maxPlainBytes: Long = BackupLimits.MAX_PLAIN_BYTES,
        onMeta: (String, Any) -> Unit = { _, _ -> },
    ): Numbers {
        val rows = LinkedHashMap<String, Int>()
        val money = LinkedHashMap<String, Double>()
        val checksums = LinkedHashMap<String, String>()
        var totalRows = 0L
        GZIPInputStream(input, 1 shl 16).use { gz ->
            val limited = LimitedInputStream(gz, maxPlainBytes, "النسخة بعد فك الضغط")
            val j = JsonIn(InputStreamReader(limited, Charsets.UTF_8))
            j.beginObject()
            while (j.hasNext()) {
                val name = j.nextName()
                if (name == "_meta" || name == "_manifest" || name == "_pending") {
                    val value = j.value()
                    onMeta(name, value)
                    if (name == "_meta" && value is JSONObject) {
                        val appSettings = value.optJSONObject("app_settings")
                        if (appSettings != null) {
                            rows["app_settings"] = appSettings.length()
                            checksums["app_settings"] = sha256(canonicalJson(appSettings))
                        }
                    }
                    continue
                }
                val cols = MONEY_COLUMNS[name] ?: emptyList()
                val sums = DoubleArray(cols.size)
                val seen = BooleanArray(cols.size)
                val settingsDigest = if (name == "settings") MessageDigest.getInstance("SHA-256") else null
                var n = 0
                j.beginArray()
                while (j.hasNext()) {
                    val row = j.value()
                    // صف مش كائن = الملف تالف (فاصلة زيادة، نص مقطوع) — بيترفض بالاسم، مش بيتعدّ صف.
                    if (row !is JSONObject) {
                        throw IllegalStateException("الملف تالف: صف في \"$name\" مش كائن JSON")
                    }
                    n++
                    totalRows++
                    if (n > BackupLimits.MAX_ROWS_PER_TABLE) {
                        throw BackupLimits.TooBig(
                            "جدول \"$name\" فيه أكتر من ${BackupLimits.MAX_ROWS_PER_TABLE} صف — مش ملف نسخة حقيقي",
                        )
                    }
                    if (totalRows > BackupLimits.MAX_TOTAL_ROWS) {
                        throw BackupLimits.TooBig(
                            "الملف فيه أكتر من ${BackupLimits.MAX_TOTAL_ROWS} صف — مش ملف نسخة حقيقي",
                        )
                    }
                    if (settingsDigest != null) {
                        val key = if (row.has("key") && !row.isNull("key")) row.optString("key") else ""
                        val value = if (row.has("value") && !row.isNull("value")) row.optString("value") else null
                        updateSettingsDigest(settingsDigest, key, value)
                    }
                    for (i in cols.indices) {
                        val v = number(row, cols[i]) ?: continue
                        sums[i] += v
                        seen[i] = true
                    }
                }
                j.endArray()
                rows[name] = n
                if (settingsDigest != null) checksums[name] = hex(settingsDigest.digest())
                for (i in cols.indices) if (seen[i]) money["$name.${cols[i]}"] = round2(sums[i])
            }
            j.endObject()
        }
        return Numbers(rows, money, checksums)
    }

    /**
     * **أرقام قاعدة الجهاز** من الجداول اللي الشاشات بتقرا منها (مش من القطع الأصلية):
     * لو صف دخل الملف وماوصلش لجدوله، العدد هنا بيبان أقل — وده بالظبط اللي ضيّع بيانات مينا قبل كده.
     */
    fun fromSql(sql: Sql): Numbers {
        val rows = LinkedHashMap<String, Int>()
        val money = LinkedHashMap<String, Double>()
        val checksums = LinkedHashMap<String, String>()

        fun put(table: String, count: Int, sums: Map<String, Double>) {
            rows[table] = count
            for ((col, v) in sums) money["$table.$col"] = round2(v)
        }

        fun one(query: String, args: List<Any?> = emptyList()): List<Any?> =
            try { sql.query(query, args).firstOrNull() ?: emptyList() } catch (e: Throwable) { emptyList() }

        fun <T> guard(block: () -> T) {
            try { block() } catch (e: Throwable) { /* جدول مش موجود في الشكل ده — مش خطأ */ }
        }

        // **الفريق والوظائف والصلاحيات والرسائل والسجل**: أعداد بس — مفيش فيهم أعمدة فلوس.
        // **الشركات** (١ يناير ٢٠٢٧): عددها بيتقارن زي الفريق — نسخة من غير شركة = ناقصة.
        for (t in listOf("companies", "roles", "members", "permissions", "scheduled_messages", "activity_log")) {
            guard {
                val r = one("SELECT COUNT(*) FROM $t")
                if (r.isNotEmpty()) put(t, int(r, 0), emptyMap())
            }
        }
        guard {
            val r = one(
                "SELECT COUNT(*), COALESCE(SUM(total),0), COALESCE(SUM(paid),0), COALESCE(SUM(subtotal),0), " +
                    "COALESCE(SUM(discount),0), COALESCE(SUM(extra_charges),0), COALESCE(SUM(refund_cash),0) FROM invoices",
            )
            if (r.isNotEmpty()) put(
                "invoices", int(r, 0),
                mapOf(
                    "total" to dbl(r, 1), "paid_amount" to dbl(r, 2), "subtotal" to dbl(r, 3),
                    "discount" to dbl(r, 4), "extra_total" to dbl(r, 5), "refund_cash" to dbl(r, 6),
                ),
            )
        }
        guard {
            val r = one(
                "SELECT COUNT(*), COALESCE(SUM(total),0), COALESCE(SUM(price),0), COALESCE(SUM(unit_cost),0), " +
                    "COALESCE(SUM(qty),0) FROM invoice_items",
            )
            if (r.isNotEmpty()) put(
                "invoice_items", int(r, 0),
                mapOf("total" to dbl(r, 1), "price" to dbl(r, 2), "unit_cost" to dbl(r, 3), "qty" to dbl(r, 4)),
            )
        }
        guard {
            val r = one("SELECT COUNT(*), COALESCE(SUM(amount),0) FROM payments")
            if (r.isNotEmpty()) put("payments", int(r, 0), mapOf("amount" to dbl(r, 1)))
        }
        // **قايمة الصور**: عدد وحجم بالبايت — الصور نفسها مش في الملف، والعدد هو اللي بيضمن
        // إن القايمة رجعت كاملة.
        guard {
            val r = one("SELECT COUNT(*), COALESCE(SUM(bytes),0) FROM doc_photos")
            if (r.isNotEmpty()) put("doc_photos", int(r, 0), mapOf("bytes" to dbl(r, 1)))
        }
        // **المصروفات**: بتتدخل في التحقق زي أي جدول مقروء — لو ملف رجع من غير مصاريفه، الفرق بيبان.
        guard {
            val r = one("SELECT COUNT(*), COALESCE(SUM(amount),0) FROM expenses")
            if (r.isNotEmpty()) put("expenses", int(r, 0), mapOf("amount" to dbl(r, 1)))
        }
        // **الشاشات الأربعة**: صف لكل صف في الملف — عدد ومجموع فلوس، زي المصروفات.
        guard {
            val r = one("SELECT COUNT(*), COALESCE(SUM(amount),0) FROM cheques")
            if (r.isNotEmpty()) put("cheques", int(r, 0), mapOf("amount" to dbl(r, 1)))
        }
        guard {
            val r = one("SELECT COUNT(*), COALESCE(SUM(amount),0) FROM rep_advances")
            if (r.isNotEmpty()) put("rep_advances", int(r, 0), mapOf("amount" to dbl(r, 1)))
        }
        guard {
            val r = one("SELECT COUNT(*) FROM customer_visits")
            if (r.isNotEmpty()) put("customer_visits", int(r, 0), emptyMap())
        }
        guard {
            val r = one("SELECT COUNT(*) FROM warehouses")
            if (r.isNotEmpty()) put("warehouses", int(r, 0), emptyMap())
        }
        guard {
            val r = one("SELECT COUNT(*), COALESCE(SUM(qty),0) FROM stock_transfers")
            if (r.isNotEmpty()) put("stock_transfers", int(r, 0), mapOf("qty" to dbl(r, 1)))
        }
        guard {
            val r = one(
                "SELECT COUNT(*), COALESCE(SUM(opening_balance),0) FROM parties WHERE kind = 'customer'",
            )
            if (r.isNotEmpty()) put("customers", int(r, 0), mapOf("opening_balance" to dbl(r, 1)))
        }
        guard {
            val r = one(
                "SELECT COUNT(*), COALESCE(SUM(opening_balance),0) FROM parties WHERE kind = 'supplier'",
            )
            if (r.isNotEmpty()) put("suppliers", int(r, 0), mapOf("opening_balance" to dbl(r, 1)))
        }
        guard {
            val r = one(
                "SELECT COUNT(*), COALESCE(SUM(qty),0), COALESCE(SUM(cost_price),0), COALESCE(SUM(sale_price),0) FROM products",
            )
            if (r.isNotEmpty()) put(
                "products", int(r, 0),
                mapOf("qty" to dbl(r, 1), "cost_price" to dbl(r, 2), "sale_price" to dbl(r, 3)),
            )
        }
        guard {
            val r = one("SELECT COUNT(*), COALESCE(SUM(qty),0) FROM stock_movements")
            if (r.isNotEmpty()) put("stock_movements", int(r, 0), mapOf("qty" to dbl(r, 1)))
        }
        guard {
            val r = one("SELECT COUNT(*) FROM price_lists")
            if (r.isNotEmpty()) put("price_lists", int(r, 0), emptyMap())
        }
        guard {
            val r = one("SELECT COUNT(*) FROM price_list_prices")
            if (r.isNotEmpty()) put("price_list_prices", int(r, 0), emptyMap())
        }
        guard {
            val settings = sql.query("SELECT key, value FROM settings ORDER BY key")
            val digest = MessageDigest.getInstance("SHA-256")
            for (row in settings) {
                updateSettingsDigest(digest, row.getOrNull(0)?.toString().orEmpty(), row.getOrNull(1)?.toString())
            }
            rows["settings"] = settings.size
            checksums["settings"] = hex(digest.digest())
        }
        return Numbers(rows, money, checksums)
    }

    /** الفروق بين أرقامين، سطر لكل فرق: العدد الأول ← العدد التاني. فاضية = مطابق. */
    fun diff(expected: Numbers, actual: Numbers): List<String> {
        val out = ArrayList<String>()
        for (t in (expected.rows.keys + actual.rows.keys).distinct().sorted()) {
            val a = expected.count(t)
            val b = actual.count(t)
            if (a != b) out.add("$t: $a إلى $b")
        }
        for (k in (expected.money.keys + actual.money.keys).distinct().sorted()) {
            val a = expected.sum(k)
            val b = actual.sum(k)
            if (Math.abs(a - b) > EPS) out.add("$k: ${fmt(a)} إلى ${fmt(b)}")
        }
        for (k in (expected.checksums.keys + actual.checksums.keys).distinct().sorted()) {
            val a = expected.checksums[k].orEmpty()
            val b = actual.checksums[k].orEmpty()
            if (a != b) out.add("$k.sha256: بصمتا الإعدادات مختلفة أو مفقودة")
        }
        return out
    }

    /**
     * **اللي على الجهاز وضاع من الملف**: عدد صفوف أقل، أو عمود فلوس كان ليه قيمة وبقى صفر.
     * ده الفحص اللي بيمسك «نسخة نست الجدول» — الملف سليم في ذاته، بس مش شايل اللي على الجهاز.
     */
    fun missingFrom(file: Numbers, device: Numbers): List<String> {
        val out = ArrayList<String>()
        for (t in device.rows.keys.sorted()) {
            val d = device.count(t)
            val f = file.count(t)
            if (d > 0 && f < d) out.add("${t}: الجهاز $d · الملف $f")
        }
        for (k in device.money.keys.sorted()) {
            val d = device.sum(k)
            val f = file.sum(k)
            if (Math.abs(d) > EPS && Math.abs(d - f) > EPS) out.add("$k: الجهاز ${fmt(d)} · الملف ${fmt(f)}")
        }
        for (k in device.checksums.keys.sorted()) {
            if (file.checksums[k] != device.checksums[k]) out.add("$k.sha256: بصمة الجهاز غير موجودة أو مختلفة في الملف")
        }
        return out
    }

    /**
     * **جداول اختفت خالص** — بوابة الاستعادة فوق بيانات موجودة. مش بنقارن المجاميع كلها بالجهاز
     * (النسخة القديمة مش لازم تساوي النهارده)، بس الجدول اللي على الجهاز وفيه صفوف وبقى في الملف
     * صفر صف، أو عمود فلوس كان ليه قيمة وبقى صفر: ده «نسخة نست حاجة»، مش نسخة قديمة.
     */
    /**
     * **جداول الشغل** (ob-111L): اللي بيتصدّر ويستورد فعلًا، وضياعه معناه ضياع شغل حقيقي.
     * الجداول اللي البرنامج بيولّدها بنفسه (`settings` · `roles` · `members` · `permissions` ·
     * `activity_log` · `scheduled_messages` · `meta`) **مش شغل المستخدم** — تثبيت جديد بيبدأ
     * فيها بصفوف، وكانت بتخلي نسخة البرنامج القديم تترفض على أي جهاز جديد.
     */
    /**
     * **الجداول اللي البرنامج بيولّدها بنفسه** — مش شغل المستخدم: إعدادات الجهاز، والوظايف
     * والأعضاء والصلاحيات والرسائل والسجل، والشركة المزروعة. دي بتتعاد بنفسها، فما ينفعش
     * تمنع استعادة على تثبيت جديد.
     *
     * **كل جدول تاني شغل** (عيب ٣٨): قبل كده كانت القايمة «المسموح» فيها ٩ جداول بس، فأي جدول
     * تاني (شيكات · عهد · زيارات · مصاريف · مخازن · تحويلات · صور مستندات) كان **بيتعدّى
     * بصمت**: البوابة تفتح، والتحقق بعد الاستعادة يقارن الجهاز بالبيان والطرفين صفر، فتقول
     * «✓ كل الأرقام مطابقة» والبيانات راحت. القايمة بقت «الممنوع» بدل «المسموح» — أي جدول
     * جديد يتضاف للبرنامج يبقى شغل تلقائيًا، مش العكس.
     */
    val DEVICE_OWNED_TABLES: Set<String> = setOf(
        "settings", "roles", "members", "permissions", "scheduled_messages", "activity_log", "companies",
    )

    /**
     * **نسخة فوق تثبيت جديد**: المقارنة على جداول الشغل بس. قاعدة الجهاز مفيهاش ولا فاتورة،
     * فما فيش شغل بيتضيع — والصفوف اللي فيها (إعدادات وأدوار وأعضاء) البرنامج بيولّدها تاني.
     */
    /**
     * **جداول فيها شغل حقيقي** — مستندات وحركات. الصفوف اللي البرنامج بيزرعها بنفسه أول تشغيل
     * (أدوار · شركة · سجل · عميل افتراضي · قايمة أسعار افتراضية) مش في القايمة دي.
     */
    val WORK_TABLES: Set<String> = setOf(
        "invoices", "invoice_items", "payments", "cheques", "expenses", "custody", "visits",
        "stock_movements", "stock_transfers", "doc_photos", "rep_advances", "customer_visits",
        "orders", "documents", "document_items",
    )

    /** فيه شغل حقيقي على الجهاز؟ (مستند أو حركة — مش صف بذرة) */
    fun hasRealWork(device: Numbers): Boolean = WORK_TABLES.any { device.count(it) > 0 }

    /**
     * **قرار البوابة على جهاز فيه صفوف**: لو مفيش شغل حقيقي (تثبيت جديد فيه صفوف بذرة بس)
     * مفيش حاجة تتخاف عليها ⇒ مفيش رفض (عيب ٤٩: عميل افتراضي وقايمة أسعار كانوا بيوقفوا
     * استعادة مينا على تثبيت جديد). ولو فيه فواتير ⇒ المقارنة الكاملة. وغير كده ⇒ جداول الشغل.
     */
    fun lostOnRestore(file: Numbers, device: Numbers): List<String> = when {
        !hasRealWork(device) -> emptyList()
        device.count("invoices") == 0 -> lostFromBusiness(file, device)
        else -> lostFrom(file, device)
    }

    fun lostFromBusiness(file: Numbers, device: Numbers): List<String> {
        val out = ArrayList<String>()
        for (t in device.rows.keys.sorted()) {
            if (t in DEVICE_OWNED_TABLES) continue
            if (device.count(t) > 0 && file.count(t) == 0) out.add("$t: الجهاز ${device.count(t)} · الملف 0")
        }
        return out
    }

    fun lostFrom(file: Numbers, device: Numbers): List<String> {
        val out = ArrayList<String>()
        for (t in device.rows.keys.sorted()) {
            if (device.count(t) > 0 && file.count(t) == 0) out.add("$t: الجهاز ${device.count(t)} · الملف 0")
        }
        for (k in device.money.keys.sorted()) {
            val d = device.sum(k)
            if (Math.abs(d) > EPS && Math.abs(file.sum(k)) <= EPS) out.add("$k: الجهاز ${fmt(d)} · الملف 0.00")
        }
        for (k in device.checksums.keys.sorted()) {
            if (file.checksums[k] != device.checksums[k]) out.add("$k: قيم الجهاز غير موجودة أو مختلفة في الملف")
        }
        return out
    }

    /** فرق محدود بالجداول اللي الجهاز بيخزّنها فعلًا. */
    fun diffProjected(expected: Numbers, actual: Numbers): List<String> {
        val out = ArrayList<String>()
        for (t in PROJECTED_TABLES.sorted()) {
            if (!expected.rows.containsKey(t) && !actual.rows.containsKey(t)) continue
            // **ملف قديم** (قبل ما الجدول يدخل التصدير): مش فرق — الترقية بتزرع الأدوار الأساسية.
            if (t in ADDED_TABLES && !actual.rows.containsKey(t)) continue
            val a = expected.count(t)
            val b = actual.count(t)
            if (a != b) out.add("$t: $a إلى $b")
        }
        for (k in expected.money.keys.sorted()) {
            if (k.substringBefore('.') !in PROJECTED_TABLES) continue
            // العمود اللي الجهاز مش بيخزّنه أصلًا (زي credit_limit) مش فرق.
            if (!actual.money.containsKey(k)) continue
            val a = expected.sum(k)
            val b = actual.sum(k)
            if (Math.abs(a - b) > EPS) out.add("$k: ${fmt(a)} إلى ${fmt(b)}")
        }
        for (k in expected.checksums.keys.sorted()) {
            if (k !in PROJECTED_TABLES) continue
            if (expected.checksums[k] != actual.checksums[k]) out.add("$k.sha256: بصمتا الإعدادات مختلفتان")
        }
        return out
    }

    /** هل الأرقام متطابقة (أعداد ومجاميع)؟ */
    fun same(a: Numbers, b: Numbers): Boolean = diff(a, b).isEmpty()

    fun round2(v: Double): Double = Math.round(v * 100.0) / 100.0

    fun fmt(v: Double): String = String.format(Locale.US, "%.2f", v)

    fun sha256(text: String): String {
        val md = MessageDigest.getInstance("SHA-256")
        val bytes = md.digest(text.toByteArray(Charsets.UTF_8))
        val sb = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            val v = b.toInt() and 0xff
            if (v < 16) sb.append('0')
            sb.append(Integer.toHexString(v))
        }
        return sb.toString()
    }

    private fun canonicalJson(value: Any?): String = when (value) {
        null, JSONObject.NULL -> "null"
        is JSONObject -> value.keys().asSequence().toList().sorted().joinToString(",", "{", "}") { key ->
            JSONObject.quote(key) + ":" + canonicalJson(value.opt(key))
        }
        is org.json.JSONArray -> (0 until value.length()).joinToString(",", "[", "]") { canonicalJson(value.opt(it)) }
        is String -> JSONObject.quote(value)
        is Number, is Boolean -> value.toString()
        else -> JSONObject.quote(value.toString())
    }

    private fun updateSettingsDigest(md: MessageDigest, key: String, value: String?) {
        val k = key.toByteArray(Charsets.UTF_8)
        val v = value?.toByteArray(Charsets.UTF_8) ?: ByteArray(0)
        md.update(java.nio.ByteBuffer.allocate(9).putInt(k.size).putInt(v.size).put(if (value == null) 0 else 1).array())
        md.update(k)
        md.update(v)
    }

    private fun hex(bytes: ByteArray): String {
        val sb = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            val v = b.toInt() and 0xff
            if (v < 16) sb.append('0')
            sb.append(Integer.toHexString(v))
        }
        return sb.toString()
    }

    private fun number(row: JSONObject, key: String): Double? {
        if (!row.has(key) || row.isNull(key)) return null
        val raw = row.opt(key) ?: return null
        val d = when (raw) {
            is Number -> raw.toDouble()
            is String -> raw.trim().toDoubleOrNull()
            else -> null
        } ?: return null
        return if (d.isNaN() || d.isInfinite()) null else d
    }

    private fun int(r: List<Any?>, i: Int): Int = (r.getOrNull(i) as? Number)?.toInt() ?: 0

    private fun dbl(r: List<Any?>, i: Int): Double = (r.getOrNull(i) as? Number)?.toDouble() ?: 0.0
}
