package com.almandoub.nativeapp

import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **استيراد من إكسل**: عملاء وموردين، أو أصناف — من ملف `.xlsx` أو `.csv`.
 *
 * المحرّك `SheetImport` بيقرا الملف ويخمّن الأعمدة؛ الشاشة دي بتورّي التخطيط وتخلي المستخدم
 * يعدّله، وبعدين بتكتب في القاعدة بـ`saveParty`/`saveItem` — نفس مسار الإضافة اليدوية،
 * فمفيش مسار كتابة تاني بيتسرّب منه رقم غلط.
 *
 * - العناوين بتتدوّر في أول ٣٠ سطر (ملفات مينا فيها سطرين عنوان فوق الجدول).
 * - الصفوف اللي مفيهاش الاسم بتتخطى وتتحسب في التقرير.
 * - السقف ٥٠٠٠ صف في المرة — أكتر من كده يتقسم لملفات.
 */
class ImportActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var col: LinearLayout
    private lateinit var status: TextView

    private var kind = "parties"
    /** `invoice_lines` = بنود فاتورة (بيع/شراء) بترجع للشاشة اللي فتحتها. */
    private var invoiceMode = false
    /** `sale` أو `purchase` — من الفاتورة اللي فتحت شاشة بنود الفاتورة. */
    private var invoiceType = "sale"
    /** نوع الطرف الافتراضي لما الملف مالوش عمود «عميل/مورد». */
    private var defaultKind = "customer"
    private data class LineRow(
        val code: String,
        val name: String,
        val qty: Double,
        val price: Double,
        val discount: Double,
        val productId: String?,
        val matchedName: String?,
        val problem: String?,
        val ambiguous: Boolean,
        var createNew: Boolean = false,
    )
    private var lines: List<LineRow> = emptyList()
    private var headers: List<String> = emptyList()
    private var rows: List<List<String>> = emptyList()
    private var mapping: MutableMap<String, Int> = LinkedHashMap()
    private var loadedName: String = ""
    private var busy = false

    private val partyFields = listOf("party_name", "party_phone", "party_kind", "opening_balance")
    private val itemFields = listOf("product_name", "product_code", "barcode", "unit", "sale_price", "cost_price", "stock_qty", "reorder_level")
    private fun fields() = if (kind == "parties") partyFields else itemFields

    private fun fieldLabel(f: String): String = when (f) {
        "party_name" -> "الاسم"
        "party_phone" -> "التليفون"
        "party_kind" -> "عميل/مورد"
        "opening_balance" -> "الرصيد الافتتاحي"
        "product_name" -> "اسم الصنف"
        "product_code" -> "الكود"
        "barcode" -> "الباركود"
        "unit" -> "الوحدة"
        "sale_price" -> "سعر البيع"
        "cost_price" -> "سعر التكلفة"
        "stock_qty" -> "المخزون"
        "reorder_level" -> "حد الطلب"
        // **مفتاح جديد ما يطلعش إنجليزي** (٢ يناير ٢٠٢٧): الاسم الخام كان بيرجع زي ما هو، فمينا
        // كان ممكن يشوف `product_sku` على الشاشة. الاسم العام مفهوم، والعنوان الحقيقي جنبه.
        else -> "عمود إضافي"
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        invoiceMode = intent.getStringExtra("mode") == "invoice_lines"
        // **بوابة الدور**: استيراد نسخة احتياطية للمالك والمدير بس. أما `invoice_lines` (بنود
        // فاتورة من ملف) فدي حاجة المندوب في شغله اليومي — مش نسخة احتياطية، وما تتقفلش.
        if (!invoiceMode && StoreInfo.blocked(this, "backup", "استيراد نسخة")) return
        // **نوع الفاتورة اللي فتحت الشاشة**: بيحدد إيه «سعر البيع» وإيه «التكلفة» للصنف الجديد.
        invoiceType = intent.getStringExtra("invoice_type") ?: "sale"
        if (invoiceMode) kind = "items"
        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 24, 24, 40)
        }
        val scroll = ScrollView(this)
        scroll.addView(col)
        setContentView(scroll)
        // **الشاشة بتترسم على طول، والقاعدة بتتفتح أول ما نحتاجها** (٢ يناير ٢٠٢٧): قبل كده
        // فتح شاشة الاستيراد كان بيستنى `AndroidDb.get` — وفتح القاعدة المشفّرة (Keystore +
        // SQLCipher + `ensureAdditions`) بياخد وقت، فمينا يدوس على أيقونة الاستيراد ويلاقي شاشة
        // فاضية والبرنامج تقيل، **قبل ما يختار أي ملف**. دلوقتي الفتح بيحصل جوّه الخيوط اللي
        // بتقرا الملف وبتستورد بس — والشاشة نفسها ما بتلمسش القاعدة خالص.
        build()
    }

    /**
     * **القاعدة عند أول استخدام** — الشاشة كلها بتبني من غيرها، وكل استعمال ليها جوّه خيط
     * خلفي (`loadInvoiceLines` · `sendLines` · `runImport`). **ممنوع تناديها من خيط الواجهة.**
     */
    private fun ensureDb(): BackupStore {
        if (!this::db.isInitialized) db = AndroidDb.get(this)
        return db
    }

    private fun build() {
        if (invoiceMode) {
            buildInvoiceLines()
            return
        }
        col.removeAllViews()
        col.addView(TextView(this).apply {
            text = "استيراد من إكسل"
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setPadding(0, 0, 0, 8)
        })
        val kinds = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for ((key, label) in listOf("parties" to "عملاء وموردين", "items" to "أصناف")) {
            kinds.addView(Tokens.action(this, label, primary = kind == key).apply {
                setOnClickListener {
                    kind = key
                    headers = emptyList(); rows = emptyList(); mapping.clear(); loadedName = ""
                    build()
                }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        col.addView(kinds)
        col.addView(Tokens.action(this, "اختار ملف إكسل (.xlsx) أو CSV", primary = true).apply {
            setOnClickListener { pickFile() }
        })
        status = TextView(this).apply {
            textSize = 13f
            setTextColor(Tokens.textMuted)
            setPadding(0, 8, 0, 8)
        }
        col.addView(status)

        if (headers.isEmpty()) {
            status.text = "لسه مفيش ملف. اختار الملف وهنقرا العناوين ونخمّن الأعمدة."
            return
        }
        status.text = "الملف: $loadedName · ${rows.size} صف"
        col.addView(TextView(this).apply {
            text = "الأعمدة"
            textSize = 16f
            setTypeface(android.graphics.Typeface.DEFAULT_BOLD)
            setTextColor(Tokens.textPrimary)
            setPadding(0, 12, 0, 4)
        })
        for (f in fields()) {
            val idx = mapping[f]
            val label = fieldLabel(f) + ": " + (idx?.let { headers.getOrNull(it).orEmpty() } ?: "مش محدد")
            col.addView(Tokens.action(this, label).apply {
                setTextColor(if (idx == null && f != "party_phone" && f != "opening_balance" &&
                    f != "product_code" && f != "barcode" && f != "unit" && f != "reorder_level" && f != "cost_price")
                    Tokens.negative else Tokens.textPrimary)
                setOnClickListener { pickColumn(f) }
            })
        }
        val nameField = if (kind == "parties") "party_name" else "product_name"
        if (mapping[nameField] == null) {
            col.addView(TextView(this).apply {
                text = "لازم تحدد عمود «" + fieldLabel(nameField) + "» قبل الاستيراد."
                textSize = 13f
                setTextColor(Tokens.negative)
                setPadding(0, 8, 0, 0)
            })
        }
        col.addView(Tokens.action(this, "استورد " + rows.size + " صف", primary = true).apply {
            isEnabled = mapping[nameField] != null && rows.isNotEmpty()
            setOnClickListener { doImport() }
        })
    }

    // ===================== بنود فاتورة (Excel) =====================

    private fun buildInvoiceLines() {
        col.removeAllViews()
        col.addView(TextView(this).apply {
            text = "بنود الفاتورة من إكسل"
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setPadding(0, 0, 0, 6)
        })
        col.addView(TextView(this).apply {
            text = "الأعمدة: كود (اختياري) · اسم · كمية · سعر · خصم ٪ (اختياري)"
            textSize = 13f
            setTextColor(Tokens.textMuted)
            setPadding(0, 0, 0, 8)
        })
        // **مصدر السعر في السطر المستورد** (قرار مينا ١ يناير ٢٠٢٧): الأصناف والكميات من الملف،
        // والسعر من محرّك التسعير المفعّل. سعر الملف احتياطي بس لو المحرّك ما لاقاش سعر.
        col.addView(TextView(this).apply {
            val purchase = invoiceType == "purchase" || invoiceType == "purchase_return"
            text = "السعر هيتحدد من طريقة التسعير اللي مختارها. لو مفيش سعر، هياخد سعر الملف.\n" +
                (if (purchase) "الفاتورة شراء، يبقى السعر تكلفة." else "الفاتورة بيع، يبقى السعر سعر بيع.") +
                " الملف ينفع مبيعات أو مشتريات — مفيش فرق."
            textSize = 13f
            setTextColor(Tokens.textMuted)
            setPadding(0, 0, 0, 10)
        })
        col.addView(Tokens.action(this, "اختار ملف إكسل (.xlsx) أو CSV", primary = true).apply {
            setOnClickListener { pickFile() }
        })
        status = TextView(this).apply {
            textSize = 13f
            setTextColor(Tokens.textMuted)
            setPadding(0, 8, 0, 8)
        }
        col.addView(status)
        if (lines.isEmpty()) {
            status.text = "لسه مفيش ملف — المعاينة بتظهر قبل أي حفظ."
            return
        }
        // **«جاهز» = اللي هيرجع فعلًا**: مشكلة = مش هيرجع، وسطر جديد من غير «اعمله صنف جديد»
        // = مش هيرجع برضه. قبل كده العدّاد كان بيوعد بأكتر من اللي بيتسلّم.
        val ok = lines.count { it.problem == null && (it.productId != null || it.createNew) }
        val bad = lines.size - ok
        status.text = "الملف: $loadedName · $ok سطر جاهز" + (if (bad > 0) " · $bad سطر مش داخل" else "")
        for ((i, l) in lines.withIndex()) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = Tokens.tile(this@ImportActivity)
                setPadding(20, 10, 20, 10)
            }
            val badge = when {
                l.problem != null -> "⚠ مشكلة"
                l.productId != null -> "متطابق"
                else -> "جديد"
            }
            card.addView(TextView(this).apply {
                text = l.name.ifBlank { "بدون اسم" } + "  ·  " + badge
                textSize = 15f
                setTextColor(
                    when {
                        l.problem != null -> Tokens.negative
                        l.productId != null -> Tokens.positive
                        else -> Tokens.warningDark
                    }
                )
            })
            card.addView(TextView(this).apply {
                text = if (l.problem != null) l.problem
                else "الكمية " + Paper.qtyText(l.qty) + " × " + Tokens.money(l.price) +
                    (if (l.discount > 0) " · خصم " + Paper.qtyText(l.discount) + "٪" else "") +
                    " = " + Tokens.money(netOf(l))
                textSize = 13f
                setTextColor(Tokens.textSecondary)
            })
            if (l.problem == null && l.productId == null) {
                val sw = android.widget.Switch(this).apply {
                    text = "اعمله صنف جديد"
                    isChecked = l.createNew
                    setOnCheckedChangeListener { _, checked -> lines[i].createNew = checked }
                }
                card.addView(sw)
            }
            col.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = 5 })
        }
        col.addView(Tokens.action(this, "أضف السطور الجاهزة للفاتورة", primary = true).apply {
            isEnabled = ok > 0
            setOnClickListener { returnLines() }
        })
    }

    private fun netOf(l: LineRow): Double {
        val line = BackupStore.DraftLine(
            productId = l.productId,
            productName = l.name,
            unit = null,
            qty = l.qty,
            price = l.price,
            discountKind = if (l.discount > 0) "percent" else null,
            discountValue = l.discount,
        )
        return line.netTotal
    }

    /** بيدوّر الصنف بالكود الأول، وبعدين بالاسم المطبَّع — والاسم اللي على أكتر من صنف ما يتخمنش. */
    private fun matchProducts(): Pair<Map<String, List<Pair<String, String>>>, Map<String, List<Pair<String, String>>>> {
        val byCode = HashMap<String, MutableList<Pair<String, String>>>()
        val byName = HashMap<String, MutableList<Pair<String, String>>>()
        for (r in db.sql.query("SELECT id, COALESCE(name,''), COALESCE(code,'') FROM products")) {
            val id = r[0] as? String ?: continue
            val name = (r[1] as? String).orEmpty()
            val code = (r[2] as? String).orEmpty()
            if (code.isNotBlank()) byCode.getOrPut(code.trim().lowercase()) { ArrayList() }.add(id to name)
            val norm = SheetImport.normalize(name)
            if (norm.isNotBlank()) byName.getOrPut(norm) { ArrayList() }.add(id to name)
        }
        return byCode to byName
    }

    private fun loadInvoiceLines(uri: Uri, name: String) {
        status.text = "بيقرا $name…"
        Thread {
            try {
                ensureDb()
                val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw IllegalStateException("الملف مش مقروء")
                val fmt = SheetImport.detect(bytes)
                val all = ArrayList<List<String>>()
                when (fmt) {
                    SheetImport.Format.XLS_OLD -> throw IllegalStateException("صيغة xls القديمة مش مدعومة — احفظها xlsx أو csv")
                    SheetImport.Format.CSV -> {
                        val text = SheetImport.decodeCsv(bytes)
                        val raw = text.split('\n')
                        val sep = SheetImport.guessSeparator(raw)
                        for (line in raw) {
                            if (all.size >= MAX_ROWS + 60) break
                            if (line.isBlank()) continue
                            all.add(SheetImport.splitLine(line.trimEnd('\r'), sep))
                        }
                    }
                    else -> XlsxReader.rows({ contentResolver.openInputStream(uri)!! }, 0) { row ->
                        if (all.size < MAX_ROWS + 60) all.add(row)
                    }
                }
                val fields = listOf("product_code", "product_name", "qty", "unit_price", "doc_discount")
                val h = SheetImport.headerRow(all, fields)
                val (head, data, byOrder) = if (h >= 0) {
                    Triple(all[h], all.drop(h + 1), false)
                } else {
                    // مفيش عناوين: الترتيب المتفق عليه كود · اسم · كمية · سعر · خصم.
                    Triple(listOf("كود", "اسم", "كمية", "سعر", "خصم"), all, true)
                }
                val guessed = if (h >= 0) SheetImport.guess(head, fields) else mapOf(
                    0 to "product_code", 1 to "product_name", 2 to "qty", 3 to "unit_price", 4 to "doc_discount",
                )
                fun col(field: String): Int? = guessed.entries.firstOrNull { it.value == field }?.key
                val codeCol = col("product_code")
                val nameCol = col("product_name")
                val qtyCol = col("qty")
                val priceCol = col("unit_price")
                val discCol = col("doc_discount")
                if (nameCol == null) throw IllegalStateException("مفيش عمود اسم الصنف في الملف")

                val (byCode, byName) = matchProducts()
                val out = ArrayList<LineRow>()
                for (r in data) {
                    if (out.size >= MAX_ROWS) break
                    if (r.all { it.isBlank() }) continue
                    val code = codeCol?.let { r.getOrNull(it)?.trim() }.orEmpty()
                    val rawName = nameCol.let { r.getOrNull(it)?.trim() }.orEmpty()
                    val qty = SheetImport.number(qtyCol?.let { r.getOrNull(it) })
                    val price = SheetImport.number(priceCol?.let { r.getOrNull(it) })
                    val disc = if (discCol != null) SheetImport.number(r.getOrNull(discCol)) else null
                    var problem: String? = null
                    var productId: String? = null
                    var matchedName: String? = null
                    var ambiguous = false
                    if (rawName.isBlank()) problem = "اسم الصنف فاضي"
                    else if (qty == null || qty <= 0.0) problem = "الكمية لازم تكون أكبر من صفر"
                    else if (price == null) problem = "السعر مش رقم"
                    else if (disc != null && (disc < 0.0 || disc > 100.0)) problem = "الخصم لازم بين ٠ و١٠٠"
                    if (problem == null) {
                        val codeKey = code.trim().lowercase()
                        val codeHits = if (codeKey.isNotBlank()) byCode[codeKey].orEmpty() else emptyList()
                        val nameHits = byName[SheetImport.normalize(rawName)].orEmpty()
                        when {
                            codeHits.size == 1 -> { productId = codeHits[0].first; matchedName = codeHits[0].second }
                            codeHits.size > 1 -> problem = "الكود ده على أكتر من صنف"
                            nameHits.size == 1 -> { productId = nameHits[0].first; matchedName = nameHits[0].second }
                            nameHits.size > 1 -> { ambiguous = true; problem = "أكتر من صنف بالاسم ده، اكتب الكود" }
                        }
                    }
                    out.add(
                        LineRow(
                            code = code,
                            name = rawName,
                            qty = qty ?: 0.0,
                            price = price ?: 0.0,
                            discount = disc ?: 0.0,
                            productId = productId,
                            matchedName = matchedName,
                            problem = problem,
                            ambiguous = ambiguous,
                        )
                    )
                }
                runOnUiThread {
                    // **حدود سطور الفاتورة** (قرار مينا، ١ يناير ٢٠٢٧): فاتورة بآلاف السطور مش حالة
                    // حقيقية، والشاشة بتتعلّق من غير ما حد يعرف السبب. فوق ١٠٠٠ سطر مفيش استيراد،
                    // وفوق ٣٠٠ سطر تأكيد. **ملفات العملاء والأصناف مش داخلة في الحد ده.**
                    if (out.size > MAX_INVOICE_LINES) {
                        lines = emptyList()
                        loadedName = ""
                        build()
                        Tokens.dialog(this)
                            .setTitle("الملف كبير")
                            .setMessage("الفاتورة أكبر من $MAX_INVOICE_LINES سطر — قسّم الملف.")
                            .setPositiveButton("تمام", null)
                            .show()
                        return@runOnUiThread
                    }
                    val proceed = {
                        lines = out
                        loadedName = name + (if (byOrder) " · الأعمدة بالترتيب" else "")
                        build()
                    }
                    if (out.size > CONFIRM_INVOICE_LINES) {
                        Tokens.dialog(this)
                            .setTitle("الملف فيه ${out.size} سطر")
                            .setMessage("الاستيراد هياخد وقت — تكمّل؟")
                            .setPositiveButton("كمّل") { _, _ -> proceed() }
                            .setNegativeButton("رجوع", null)
                            .show()
                    } else {
                        proceed()
                    }
                }
            } catch (e: Throwable) {
                runOnUiThread {
                    status.text = ""
                    Tokens.dialog(this).setMessage((e.message ?: "قراءة بنود الفاتورة")).setPositiveButton("تمام", null).show()
                }
            }
        }.start()
    }

    /**
     * بترجّع السطور للفاتورة كـJSON — الملف نفسه ما بيتخزنش ولا بيتحفظ في القاعدة.
     *
     * **قبل ما يتم**: اللي هيتشال بيتقال. السطور اللي عليها مشكلة أو مش مختارة «اعمله صنف جديد»
     * كانت بتتشال في السر والزرار بيقول «N سطر جاهز» — فالمستخدم يلاقي الفاتورة بأقل من اللي شاف.
     */
    private fun returnLines() {
        val ready = lines.count { it.problem == null && (it.productId != null || it.createNew) }
        val dropped = lines.size - ready
        if (ready == 0) {
            Tokens.dialog(this)
                .setMessage("مفيش سطر جاهز — علّم «اعمله صنف جديد» على السطور اللي عايزها.")
                .setPositiveButton("تمام", null)
                .show()
            return
        }
        if (dropped > 0) {
            val why = lines.filter { it.problem != null }.take(3).map { it.name + ": " + it.problem }
            Tokens.dialog(this)
                .setTitle("هيرجع $ready سطر من ${lines.size}")
                .setMessage(
                    "$dropped سطر مش هيرجع:\n" +
                        (if (why.isEmpty()) "سطور مش مختارة «اعمله صنف جديد»." else why.joinToString("\n")),
                )
                .setPositiveButton("كمّل") { _, _ -> sendLines() }
                .setNegativeButton("رجوع", null)
                .show()
            return
        }
        sendLines()
    }

    /** الكتابة على خيط خلفي — كانت بتكتب صنف جديد جوه `onClick` على خيط الواجهة. */
    private fun sendLines() {
        status.text = "بيجهّز السطور…"
        val snapshot = lines
        val type = invoiceType
        Thread {
            ensureDb()
            val out = org.json.JSONArray()
            val failed = ArrayList<String>()
            // **الخرائط بتتحدّث بعد كل صنف بيتعمل** (مراجع ٢، ١ يناير ٢٠٢٧): قبل كده المطابقة كانت
            // بتتبني مرة واحدة قبل التشغيل، فصفّين بنفس الاسم في نفس الملف كانوا بيعملوا **صنفين
            // جداد** لنفس البند. دلوقتي التاني بيلاقي اللي الأول عمله.
            val madeByName = HashMap<String, String>()
            val madeByCode = HashMap<String, String>()
            for (l in snapshot) {
                if (l.problem != null) continue
                var id = l.productId
                if (id == null) {
                    if (!l.createNew) continue
                    val nameKey = SheetImport.normalize(l.name)
                    val codeKey = l.code.trim().lowercase()
                    val made = (if (codeKey.isNotBlank()) madeByCode[codeKey] else null)
                        ?: (if (nameKey.isNotBlank()) madeByName[nameKey] else null)
                    if (made != null) {
                        id = made
                    } else {
                        val newId = try {
                            db.saveItem(newItemDraft(l, type))
                        } catch (e: Throwable) {
                            null
                        }
                        if (newId == null) {
                            failed.add(l.name)
                            continue
                        }
                        id = newId
                        if (nameKey.isNotBlank()) madeByName[nameKey] = newId
                        if (codeKey.isNotBlank()) madeByCode[codeKey] = newId
                    }
                }
                out.put(
                    org.json.JSONObject()
                        .put("product_id", id)
                        .put("name", l.matchedName ?: l.name)
                        .put("qty", l.qty)
                        .put("price", l.price)
                        .put("discount_percent", l.discount)
                )
            }
            runOnUiThread {
                status.text = ""
                if (failed.isNotEmpty()) {
                    Tokens.dialog(this)
                        .setMessage("مش قادر أعمل صنف لـ: " + failed.take(5).joinToString(" · "))
                        .setPositiveButton("تمام", null)
                        .show()
                }
                val data = Intent()
                data.putExtra(EXTRA_LINES, out.toString())
                setResult(RESULT_OK, data)
                finish()
            }
        }.start()
    }

    /**
     * **صنف جديد من بند الفاتورة**: في **فاتورة شراء** السعر اللي في الملف هو سعر الشراء يبقى تكلفة،
     * وسعر البيع **مش معروف** (ما بنخترعش ربح). في البيع العكس. والكود اللي في الملف بيتاخد —
     * قبل كده كان بيتشال، فالصنف الجديد ما بيلاقيهوش بحث بالكود.
     */
    private fun newItemDraft(l: LineRow, type: String): BackupStore.ItemDraft {
        val purchase = type == "purchase" || type == "purchase_return"
        return BackupStore.ItemDraft(
            name = l.name,
            code = l.code.ifBlank { null },
            salePrice = if (purchase) 0.0 else l.price,
            costPrice = if (purchase) l.price else 0.0,
            qty = 0.0,
        )
    }

    private fun pickFile() {
        val i = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }
        try {
            startActivityForResult(i, REQUEST_FILE)
        } catch (e: Throwable) {
            Tokens.dialog(this).setMessage("مش قادر أفتح ملفات الجهاز.").setPositiveButton("تمام", null).show()
        }
    }

    @Deprecated("Activity result without AndroidX")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQUEST_FILE || resultCode != RESULT_OK) return
        val uri = data?.data ?: return
        if (invoiceMode) loadInvoiceLines(uri, fileNameOf(uri)) else loadFile(uri)
    }

    private fun loadFile(uri: Uri) {
        val name = try {
            contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        } catch (e: Throwable) {
            null
        } ?: "ملف"
        status.text = "بيقرا $name…"
        Thread {
            val error = try {
                val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw IllegalStateException("الملف مش مقروء")
                val fmt = SheetImport.detect(bytes)
                val all = ArrayList<List<String>>()
                when (fmt) {
                    SheetImport.Format.XLS_OLD -> throw IllegalStateException("صيغة xls القديمة مش مدعومة — احفظ الملف xlsx أو csv")
                    SheetImport.Format.CSV -> {
                        val text = SheetImport.decodeCsv(bytes)
                        val lines = text.split('\n')
                        val sep = SheetImport.guessSeparator(lines)
                        for (line in lines) {
                            if (all.size >= MAX_ROWS + 60) break
                            if (line.isBlank()) continue
                            all.add(SheetImport.splitLine(line.trimEnd('\r'), sep))
                        }
                    }
                    else -> {
                        XlsxReader.rows({ contentResolver.openInputStream(uri)!! }, 0) { row ->
                            if (all.size < MAX_ROWS + 60) all.add(row)
                        }
                    }
                }
                val h = SheetImport.headerRow(all, fields())
                if (h < 0) throw IllegalStateException("مش لاقي سطر عناوين — لازم يكون فيه عمود اسم")
                val head = all[h]
                val data = all.drop(h + 1).filter { r -> r.any { it.isNotBlank() } }.take(MAX_ROWS)
                val guessed = SheetImport.guess(head, fields())
                null to Triple(head, data, guessed)
            } catch (e: Throwable) {
                e to null
            }
            runOnUiThread {
                val e = error.first
                if (e != null) {
                    status.text = ""
                    Tokens.dialog(this).setMessage((e.message ?: "قراءة الملف")).setPositiveButton("تمام", null).show()
                    return@runOnUiThread
                }
                val t = error.second ?: return@runOnUiThread
                headers = t.first
                rows = t.second
                mapping = LinkedHashMap()
                for ((colIdx, f) in t.third) mapping[f] = colIdx
                loadedName = name
                build()
            }
        }.start()
    }

    private fun pickColumn(field: String) {
        val items = ArrayList<String>()
        items.add("مش محدد")
        items.addAll(headers)
        Tokens.dialog(this).setTitle("عمود «" + fieldLabel(field) + "»")
            .setItems(items.toTypedArray()) { _, which ->
                mapping.remove(field)
                if (which > 0) {
                    val colIdx = which - 1
                    // العمود ما يتكررش على حقلين.
                    val old = mapping.entries.firstOrNull { it.value == colIdx }?.key
                    if (old != null) mapping.remove(old)
                    mapping[field] = colIdx
                }
                build()
            }.show()
    }

    /**
     * **الاستيراد**: مطابقة الأول، وبعدين كتابة **في معاملة واحدة** (إما الكل أو ولا حاجة).
     *
     * المطابقة (١ يناير ٢٠٢٧) — عشان استيراد نفس الملف مرتين ما يعملش عملاء وأصناف مكررين
     * وأرصدة افتتاحية مضاعفة:
     * - **أطراف**: التليفون المطبَّع، وإلا الاسم المطبَّع لو مالوش نظير تاني.
     * - **أصناف**: الكود، وإلا الباركود، وإلا الاسم المطبَّع لو مالوش نظير تاني.
     * الموجود بيتخطى (مش بيتعدّل — شغل المستخدم ما بيتمسحش)، والعدد بيتقال في التقرير.
     */
    private fun doImport() {
        if (busy) return
        val nameField = if (kind == "parties") "party_name" else "product_name"
        if (mapping[nameField] == null) return
        // **مفيش عمود نوع**: بنسأل مرة بدل ما نخمّن «عميل» — مورد يتحول عميل ورصيده يروح الجانب الغلط.
        if (kind == "parties" && mapping["party_kind"] == null) {
            Tokens.dialog(this)
                .setTitle("الملف ده إيه؟")
                .setMessage("مفيش عمود «عميل/مورد» في الملف — اختار نوع الحسابات اللي فيه:")
                .setPositiveButton("عملاء") { _, _ -> defaultKind = "customer"; runImport() }
                .setNeutralButton("موردين") { _, _ -> defaultKind = "supplier"; runImport() }
                .setNegativeButton("إلغاء", null)
                .show()
            return
        }
        runImport()
    }

    private fun runImport() {
        if (busy) return
        busy = true
        val nameField = if (kind == "parties") "party_name" else "product_name"
        val kindNow = kind
        val map = HashMap(mapping)
        val data = rows
        val fallbackKind = defaultKind
        status.text = "بيستورد…"
        Thread {
            ensureDb()
            var created = 0
            var existing = 0
            val existingNames = ArrayList<String>(3)
            var noName = 0
            var badKind = 0
            val problems = ArrayList<String>()
            var fatal: String? = null
            try {
                val partyByPhone = HashMap<String, String>()
                val partyByName = HashMap<String, MutableList<String>>()
                val itemByCode = HashMap<String, String>()
                val itemByBarcode = HashMap<String, String>()
                val itemByName = HashMap<String, MutableList<String>>()
                if (kindNow == "parties") {
                    for (r in db.sql.query("SELECT id, COALESCE(name,''), COALESCE(phone,'') FROM parties")) {
                        val id = r[0] as? String ?: continue
                        val nm = (r[1] as? String).orEmpty()
                        val ph = PhoneNumbers.normalize((r[2] as? String).orEmpty())
                        if (ph.isNotBlank() && !partyByPhone.containsKey(ph)) partyByPhone[ph] = id
                        val key = SheetImport.normalize(nm)
                        if (key.isNotBlank()) partyByName.getOrPut(key) { ArrayList() }.add(id)
                    }
                } else {
                    for (r in db.sql.query("SELECT id, COALESCE(name,''), COALESCE(code,''), COALESCE(barcode,'') FROM products")) {
                        val id = r[0] as? String ?: continue
                        val nm = (r[1] as? String).orEmpty()
                        val code = (r[2] as? String).orEmpty().trim().lowercase()
                        val bc = (r[3] as? String).orEmpty().trim().lowercase()
                        if (code.isNotBlank() && !itemByCode.containsKey(code)) itemByCode[code] = id
                        if (bc.isNotBlank() && !itemByBarcode.containsKey(bc)) itemByBarcode[bc] = id
                        val key = SheetImport.normalize(nm)
                        if (key.isNotBlank()) itemByName.getOrPut(key) { ArrayList() }.add(id)
                    }
                }
                // **اللي بيتعمل في نفس التشغيل بيتسجّل** (١ يناير ٢٠٢٧): الخرائط فوق مبنية من
                // القاعدة قبل اللوب، فمن غير التسجيل ده صفّين متطابقين في نفس الملف بيتعملوا مرتين.
                val dedupe = SheetDedupe()
                // **معاملة واحدة**: لو التطبيق اتقفل في النص، مفيش استيراد جزئي.
                db.sql.transaction {
                    for ((i, r) in data.withIndex()) {
                        fun cell(f: String): String? = map[f]?.let { r.getOrNull(it)?.trim() }?.takeIf { it.isNotEmpty() }
                        val name = cell(nameField)
                        if (name == null) {
                            noName++
                            continue
                        }
                        if (kindNow == "parties") {
                            val phone = cell("party_phone")?.let { PhoneNumbers.normalize(it) }?.ifEmpty { null }
                            val nameKey = SheetImport.normalize(name)
                            val madeKey = dedupe.partyKey(phone, nameKey)
                            val madeId = dedupe.find(madeKey)
                            val byPhone = phone?.let { partyByPhone[it] }
                            val byName = partyByName[nameKey]?.takeIf { it.size == 1 }?.firstOrNull()
                            if (madeId != null || byPhone != null || byName != null) {
                                existing++
                                if (existingNames.size < 3) existingNames.add(name)
                                continue
                            }
                            val kindText = cell("party_kind").orEmpty()
                            val partyKind = when {
                                kindText.isBlank() -> fallbackKind
                                isSupplier(kindText) -> "supplier"
                                isCustomer(kindText) -> "customer"
                                else -> {
                                    badKind++
                                    if (problems.size < 5) problems.add("صف ${i + 1}: نوع «$kindText» مش مفهوم — اتخطى")
                                    continue
                                }
                            }
                            val newPartyId = db.saveParty(
                                BackupStore.PartyDraft(
                                    kind = partyKind,
                                    name = name,
                                    phone = phone,
                                    openingBalance = SheetImport.number(cell("opening_balance")) ?: 0.0,
                                )
                            )
                            dedupe.remember(madeKey, newPartyId)
                        } else {
                            val code = cell("product_code")
                            val barcode = cell("barcode")
                            val nameKey = SheetImport.normalize(name)
                            val madeKey = dedupe.itemKey(code, barcode, nameKey)
                            val madeId = dedupe.find(madeKey)
                            val byCode = code?.trim()?.lowercase()?.let { itemByCode[it] }
                            val byBarcode = barcode?.trim()?.lowercase()?.let { itemByBarcode[it] }
                            val byName = itemByName[nameKey]?.takeIf { it.size == 1 }?.firstOrNull()
                            if (madeId != null || byCode != null || byBarcode != null || byName != null) {
                                existing++
                                if (existingNames.size < 3) existingNames.add(name)
                                continue
                            }
                            val newItemId = db.saveItem(
                                BackupStore.ItemDraft(
                                    name = name,
                                    code = code,
                                    barcode = barcode,
                                    unit = cell("unit"),
                                    salePrice = SheetImport.number(cell("sale_price")) ?: 0.0,
                                    costPrice = SheetImport.number(cell("cost_price")) ?: 0.0,
                                    qty = SheetImport.number(cell("stock_qty")) ?: 0.0,
                                    minQty = SheetImport.number(cell("reorder_level")) ?: 0.0,
                                )
                            )
                            dedupe.remember(madeKey, newItemId)
                        }
                        created++
                    }
                }
            } catch (e: Throwable) {
                // **التراجع**: المعاملة اتلغت، فمفيش صف نص-نص.
                created = 0
                existing = 0
                fatal = e.message ?: e.javaClass.simpleName
            }
            runOnUiThread {
                busy = false
                status.text = ""
                if (fatal != null) {
                    Tokens.dialog(this)
                        .setMessage("الاستيراد اتلغى — مفيش صف اتكتب:\n" + fatal)
                        .setPositiveButton("تمام", null)
                        .show()
                    return@runOnUiThread
                }
                val message = buildString {
                    append("اتضاف $created")
                    // **أول ٣ أسماء اتخطّت**: مينا يشوف بعينه إن اللي عنده ما اتلمسش.
                    if (existing > 0) {
                        append(" · موجود أصلًا واتخطى $existing")
                        if (existingNames.isNotEmpty()) append(" (" + existingNames.joinToString(" · ") + ")")
                    }
                    if (noName > 0) append(" · بدون اسم $noName")
                    if (badKind > 0) append(" · نوعه مش مفهوم $badKind")
                    if (problems.isNotEmpty()) append("\n" + problems.joinToString(" · "))
                }
                Tokens.dialog(this).setMessage(message).setPositiveButton("تمام") { _, _ -> build() }.show()
            }
        }.start()
    }

    private fun isSupplier(t: String): Boolean =
        t.contains("مورد") || t.contains("supplier", true) || t.trim().equals("S", true)

    private fun isCustomer(t: String): Boolean =
        t.contains("عميل") || t.contains("زبون") || t.contains("customer", true) || t.trim().equals("C", true)

    private fun fileNameOf(uri: Uri): String = try {
        contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
    } catch (e: Throwable) {
        null
    } ?: "ملف"

    companion object {
        private const val REQUEST_FILE = 8301
        private const val MAX_ROWS = 5000
        /** **أقصى عدد سطور لفاتورة مستوردة** (قرار مينا، ١ يناير ٢٠٢٧): فوق كده مفيش استيراد. */
        private const val MAX_INVOICE_LINES = 1000
        /** **من كام سطر نسأل قبل ما نكمّل** — الاستيراد بيملأ الشاشة سطر سطر. */
        private const val CONFIRM_INVOICE_LINES = 300

        /** مفتاح السطور اللي بترجع للفاتورة (JSON array). */
        const val EXTRA_LINES = "invoice_lines"

        /** تفتح شاشة بنود الفاتورة من شاشة الفاتورة (بيع أو شراء). */
        fun startForInvoice(activity: android.app.Activity, requestCode: Int, invoiceType: String = "sale") {
            activity.startActivityForResult(
                Intent(activity, ImportActivity::class.java)
                    .putExtra("mode", "invoice_lines")
                    .putExtra("invoice_type", invoiceType),
                requestCode,
            )
        }
    }
}
