package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.os.SystemClock
import android.text.Editable
import android.text.TextWatcher
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView

/** العملاء والموردين بأرصدتهم. الرصيد جاي من طبقة الحساب، مش محسوب هنا. */
class PartiesActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var list: ListView
    private lateinit var stats: TextView
    private lateinit var empty: TextView
    private lateinit var customersBtn: Button
    private lateinit var suppliersBtn: Button
    private lateinit var adapter: ArrayAdapter<String>

    /** **خانة البحث** — محفوظة عشان الإضافة تقدر تفضّيها (٢ يناير ٢٠٢٧). */
    private var searchField: android.widget.EditText? = null

    private val lines = ArrayList<String>()
    private val ids = ArrayList<String>()
    private var offset = 0
    private var loading = false
    private var exhausted = false
    private var query: String? = null
    private var kind = "customer"
    /** **فلتر الأطراف محفوظ**: الرصيد (عليه/ليه/مصفّى) والترتيب — بيرجع زي ما هو بعد ما تقفل الشاشة. */
    /** **الافتراضي: اللي رصيده صفر مخفي** (قرار مينا، ١ يناير ٢٠٢٧) — الفلتر نفسه في SQL. */
    private var partyFilter = BackupStore.PartyFilter(hideZero = true)
    private var filterChip: TextView? = null
    private var filterRestored = false
    private val pageSize = 50
    private val t0 = SystemClock.uptimeMillis()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **نوع الطرف من النداء**: بلاطة «العملاء» وبلاطة «الموردين» بيفتحوا نفس الشاشة
        // على نوعها — شاشة واحدة ومنطق واحد، والفرق في الفلتر بس.
        intent.getStringExtra("kind")?.let { k -> if (k == "customer" || k == "supplier") kind = k }
        try { buildUi() } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        stats = TextView(this).apply { setPadding(24, 24, 24, 8); textSize = 13f; text = "" }
        root.addView(stats)

        val tabs = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(12, 4, 12, 4)
        }
        customersBtn = Tokens.action(this, "العملاء", primary = true)
        suppliersBtn = Tokens.action(this, "الموردين")
        customersBtn.setOnClickListener { switchKind("customer") }
        suppliersBtn.setOnClickListener { switchKind("supplier") }
        fun weight(v: View) = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(4, 0, 4, 0) }
        tabs.addView(customersBtn, weight(customersBtn))
        tabs.addView(suppliersBtn, weight(suppliersBtn))
        tabs.addView(Tokens.action(this, "+ جديد").apply {
            text = "+ جديد"
            setOnClickListener { addParty() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(4, 0, 4, 0) })
        root.addView(tabs)

        val search = Tokens.field(this).apply {
            hint = "ابحث بالاسم أو التليفون"
            textSize = 14f
            setPadding(16, 8, 16, 8)
        }
        root.addView(search)
        searchField = search

        // **كشف كل الحسابات** (#73): ورقة واحدة فيها كل الأطراف وأرصدتها — طباعة أو PDF.
        // قاعدة الويب (`parties.tsx:935`): الورق بيطبع **الصفوف المعروضة**، وبيطبع معاها إجمالي
        // كل الأطراف كمان، عشان مجموع مفلتر ما يتقراش أبدًا على إنه كل الدفاتر.
        val sheetRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(12, 0, 12, 4)
        }
        fun half(v: View) = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(4, 0, 4, 0) }
        val printSheet = Tokens.action(this, "طباعة الكشف")
        printSheet.setOnClickListener { outputSummary(share = false) }
        val shareSheet = Tokens.action(this, "مشاركة PDF")
        shareSheet.setOnClickListener { outputSummary(share = true) }
        sheetRow.addView(printSheet, half(printSheet))
        sheetRow.addView(shareSheet, half(shareSheet))
        root.addView(sheetRow)

        // **زرار الفلتر**: بيكتب الفلتر الشغّال، ودوسه بيفتح الاختيارات. الفلترة والترتيب في SQL.
        val chip = TextView(this).apply {
            textSize = 13f
            setPadding(px(14), px(8), px(14), px(8))
            setTextColor(Tokens.textPrimary)
            background = Tokens.plate(this@PartiesActivity, Tokens.surface, Tokens.border)
            setOnClickListener { openFilterDialog() }
        }
        filterChip = chip
        val filterRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(px(8), px(6), px(8), px(2))
            addView(chip, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        root.addView(filterRow)

        empty = TextView(this).apply {
            textSize = 14f
            setTextColor(Tokens.textMuted)
            gravity = android.view.Gravity.CENTER
            setPadding(px(24), px(48), px(24), px(24))
            visibility = View.GONE
        }
        root.addView(empty, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        list = ListView(this).apply { setBackgroundColor(Tokens.bg); divider = null; dividerHeight = 0 }
        list.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        root.addView(list)

        // **صف الحساب بالثيم**: الاسم بحبر غامق، والرصيد بلونه الوظيفي (كورال = عليه، تيل = ليه).
        adapter = object : ArrayAdapter<String>(this, android.R.layout.simple_list_item_2, android.R.id.text1, lines) {
            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val row = (convertView as? LinearLayout) ?: LinearLayout(this@PartiesActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    setPadding(24, 14, 24, 14)
                }
                val parts = lines[position].split("\u0001")
                val name = parts.getOrNull(0).orEmpty()
                val money = parts.getOrNull(1).orEmpty()
                val nameView = TextView(this@PartiesActivity).apply {
                    text = name
                    textSize = Tokens.body
                    setTypeface(Fonts.weight(this@PartiesActivity, Fonts.BOLD))
                    setTextColor(Tokens.textPrimary)
                }
                val moneyView = TextView(this@PartiesActivity).apply {
                    text = money
                    textSize = Tokens.rowNumber
                    setTypeface(Fonts.weight(this@PartiesActivity, Fonts.BLACK))
                    setPadding(0, 4, 0, 0)
                }
                // الرصيد: سالب = عليه (كورال)، موجب = ليه (تيل)، صفر = حبر باهت
                val amount = Regex("-?[0-9,]+(\\.[0-9]+)?").find(money)?.value?.replace(",", "")?.toDoubleOrNull()
                // **قاعدة الثيم**: الرقم الأحمر = رصيد عليه (فلوس لازم تتحصّل)، الأخضر = ليه.
                moneyView.setTextColor(
                    when {
                        amount == null || amount == 0.0 -> Tokens.textMuted
                        amount > 0 -> Tokens.coralDark
                        else -> Tokens.greenDark
                    }
                )
                row.removeAllViews()
                Tokens.cardify(row)
                // **شيب صورة العميل** على الشمال، والاسم والرصيد على اليمين.
                val inner = LinearLayout(this@PartiesActivity).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    gravity = android.view.Gravity.CENTER_VERTICAL
                }
                val col = LinearLayout(this@PartiesActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                }
                col.addView(nameView)
                col.addView(moneyView)
                inner.addView(col, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                val d = resources.displayMetrics.density
                inner.addView(Tokens.avatar(this@PartiesActivity, name), LinearLayout.LayoutParams(
                    (38 * d).toInt(), (38 * d).toInt(),
                ).apply { marginStart = (10 * d).toInt() })
                row.addView(inner)
                return row
            }
        }
        Tokens.spacedList(list)
        list.adapter = adapter
        list.emptyView = empty
        list.setOnItemClickListener { _, _, position, _ ->
            val id = ids.getOrNull(position) ?: return@setOnItemClickListener
            startActivity(Intent(this, PartyActivity::class.java).putExtra("id", id))
        }
        list.setOnScrollListener(object : android.widget.AbsListView.OnScrollListener {
            override fun onScrollStateChanged(view: android.widget.AbsListView?, state: Int) {}
            override fun onScroll(view: android.widget.AbsListView?, first: Int, visible: Int, count: Int) {
                if (!loading && !exhausted && first + visible >= count - 5) loadPage()
            }
        })
        setContentView(root)

        Thread {
            db = AndroidDb.get(this)
            runOnUiThread { reload() }
        }.start()

        search.addTextChangedListener(object : TextWatcher {
            private var last = 0L
            override fun afterTextChanged(s: Editable?) {
                val now = SystemClock.uptimeMillis(); last = now
                search.postDelayed({
                    if (last == now) { query = s?.toString()?.trim()?.ifEmpty { null }; reload() }
                }, 250)
            }
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
    }

    /** إضافة طرف من نفس الشاشة. */
    private fun addParty() {
        startActivityForResult(
            android.content.Intent(this, PartyEditActivity::class.java).putExtra("kind", kind),
            REQ_ADD_PARTY,
        )
    }

    /**
     * **الطرف الجديد يبان بعد الحفظ** (٢ يناير ٢٠٢٧): القايمة بتخفي رصيد الصفر افتراضيًا، والطرف
     * الجديد رصيده صفر — فكان بيتحفظ فعلًا ويختفي، والمستخدم يفتكر إن الحفظ ضاع.
     * هنا: بنشيل «بدون رصيد صفر» **للجلسة دي بس** (من غير ما نثبّتها في الإعدادات)، بنفضّي البحث،
     * وبننزل على صف الطرف الجديد.
     */
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: android.content.Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != REQ_ADD_PARTY) return
        val savedId = data?.getStringExtra(PartyEditActivity.EXTRA_SAVED_PARTY_ID)
        // **الف فلتر بيتثبت**: `saveFilter()` مش بتتنادى هنا بقصد — الإعداد المحفوظ زي ما هو.
        partyFilter = partyFilter.copy(hideZero = false)
        searchField?.let { if (it.text.isNotEmpty()) it.setText("") }
        query = null
        scrollToId = savedId
        updateFilterChip()
        reload()
    }

    private companion object {
        const val REQ_ADD_PARTY = 4711
    }

    private fun switchKind(k: String) {
        if (kind == k) return
        kind = k
        reload()
    }

    /** **صف الطرف الجديد اللي بننزل عليه** بعد الإضافة (٢ يناير ٢٠٢٧). */
    private var scrollToId: String? = null

    private var firstResume = true
    private var pendingReload = false
    private var generation = 0

    /** نفس قاعدة القايمة: الأرصدة بتتغيّر بعد أي فاتورة، فرجوع الشاشة بيعيد أول صفحة. */
    override fun onResume() {
        super.onResume()
        StoreInfo.setLastScreen(this, "parties")
        if (firstResume) {
            firstResume = false
            return
        }
        try {
            if (loading) pendingReload = true else reload()
        } catch (ignored: Throwable) {
        }
    }

    /**
     * **كشف كل الحسابات** (#73): كل أطراف النوع الحالي بأرصدتها على ورقة واحدة، بالأرقام اللي
     * على الشاشة بالحرف (نفس `pagePartiesFiltered` ونفس `partyTotals`) — مفيش رقم بيتحسب هنا.
     */
    private fun outputSummary(share: Boolean) {
        val k = kind
        val f = partyFilter.copy(kind = k, query = query)
        val label = if (k == "supplier") "الموردين" else "العملاء"
        Thread {
            val rows = ArrayList<BackupStore.PartyRow>()
            try {
                var off = 0
                while (true) {
                    val page = db.pagePartiesFiltered(off, 500, f)
                    rows.addAll(page)
                    if (page.size < 500) break
                    off += page.size
                }
            } catch (e: Throwable) {
            }
            val all = try { db.partyTotals(k) } catch (e: Throwable) { 0.0 to 0 }
            val html = summaryHtml(label, rows, all.first, all.second)
            runOnUiThread {
                if (rows.isEmpty()) {
                    Tokens.dialog(this).setMessage("مفيش أطراف في القايمة دي.").setPositiveButton("تمام", null).show()
                    return@runOnUiThread
                }
                if (share) {
                    PdfShare.share(this, html, "كشف-" + label + "-" + java.time.LocalDate.now())
                } else {
                    val web = android.webkit.WebView(this)
                    web.settings.javaScriptEnabled = false
                    web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
                    web.webViewClient = object : android.webkit.WebViewClient() {
                        override fun onPageFinished(view: android.webkit.WebView, url: String) {
                            val pm = getSystemService(android.content.Context.PRINT_SERVICE) as android.print.PrintManager
                            pm.print("كشف " + label, view.createPrintDocumentAdapter("accounts-" + k), null)
                        }
                    }
                }
            }
        }.start()
    }

    private fun summaryHtml(
        label: String,
        rows: List<BackupStore.PartyRow>,
        allTotal: Double,
        allCount: Int,
    ): String {
        val body = StringBuilder()
        for (r in rows) {
            body.append("<tr><td>" + esc(r.name) + "</td><td>" + esc(r.phone?.let { PhoneNumbers.normalize(it) } ?: "") +
                "</td><td>" + Paper.money(r.balance) + "</td></tr>")
        }
        val shown = rows.sumOf { it.balance }
        // **المجموع المعروض والإجمالي الحقيقي**: لو الفلتر شايل صفوف، الورقة بتقول الاتنين.
        val extra = if (rows.size != allCount) {
            "<tr><td colspan=\"2\"><b>إجمالي كل " + esc(label) + " (" + allCount + ")</b></td><td><b>" +
                Paper.money(allTotal) + "</b></td></tr>"
        } else ""
        return """
            <!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8">
            <style>
              body { font-family: sans-serif; padding: 12px; color: #222; }
              h1 { font-size: 18px; margin: 0 0 2px 0; }
              .sub { color: #666; font-size: 12px; margin-bottom: 10px; }
              table { width: 100%; border-collapse: collapse; font-size: 12px; }
              th, td { border-bottom: 1px solid #ddd; padding: 5px 4px; text-align: right; }
              th { background: #f4f4f4; }
            </style></head><body>
            <h1>كشف ${esc(label)}</h1>
            <div class="sub">${esc(StoreInfo.name(this))} · ${esc(java.time.LocalDate.now().toString())}</div>
            <table>
              <tr><th>الاسم</th><th>الهاتف</th><th>الرصيد</th></tr>
              $body
              <tr><td colspan="2"><b>إجمالي المعروض (${rows.size})</b></td><td><b>${Paper.money(shown)}</b></td></tr>
              $extra
            </table>
            </body></html>
        """.trimIndent()
    }

    private fun esc(v: String): String = v
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")

    private fun reload() {
        // **جيل جديد**: أي تحميل قديم بيرجع بعد تغيير البحث أو الفلتر بيتشال، مش بيتضاف فوق الجديد.
        generation++
        lines.clear(); ids.clear(); adapter.notifyDataSetChanged()
        offset = 0; exhausted = false; loading = false
        loadPage()
    }

    private fun px(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    /** الفلتر محفوظ في الإعدادات كنص بسيط: الرصيد|الترتيب. */
    private fun loadFilter() {
        try {
            val raw = db.setting("filter:parties") ?: return
            val parts = raw.split("|")
            partyFilter = partyFilter.copy(
                balance = parts.getOrNull(0)?.ifBlank { null },
                // **الافتراضي «الأحدث»** (قرار مينا ١ يناير ٢٠٢٧).
                sort = parts.getOrNull(1)?.ifBlank { "newest" } ?: "newest",
                // الجزء التالت مالوش قيمة محفوظة قبل كده يبقى الافتراضي «مخفي».
                hideZero = parts.getOrNull(2)?.let { it != "0" } ?: true,
            )
        } catch (ignored: Throwable) {
        }
    }

    private fun saveFilter() {
        try {
            db.setSetting(
                "filter:parties",
                (partyFilter.balance ?: "") + "|" + partyFilter.sort + "|" + (if (partyFilter.hideZero) "1" else "0"),
            )
        } catch (ignored: Throwable) {
        }
    }

    private fun updateFilterChip() {
        val parts = ArrayList<String>()
        when (partyFilter.balance) {
            "debtor" -> parts.add("عليهم فلوس")
            "creditor" -> parts.add("لهم فلوس")
            "settled" -> parts.add("مصفّرين")
        }
        if (partyFilter.hideZero) parts.add("بدون رصيد صفر")
        when (partyFilter.sort) {
            "newest" -> parts.add("الأحدث")
            "name_asc" -> parts.add("الاسم من الألف للياء")
            "name_desc" -> parts.add("الاسم من الياء للألف")
            "balance_asc" -> parts.add("الأصغر أولًا")
        }
        filterChip?.text = if (parts.isEmpty()) "فلتر" else "فلتر: " + parts.joinToString(" · ")
    }

    private fun openFilterDialog() {
        val options = arrayOf(
            "كل الأرصدة", "عليهم فلوس", "لهم فلوس", "مصفّرين",
            "الأكبر مديونية", "الأصغر مديونية", "الاسم من الألف للياء", "الاسم من الياء للألف",
            if (partyFilter.hideZero) "إظهار اللي رصيدهم صفر" else "إخفاء اللي رصيدهم صفر",
            "مسح الفلتر",
        )
        Tokens.dialog(this).setItems(options) { _, which ->
            partyFilter = when (which) {
                0 -> partyFilter.copy(balance = null)
                1 -> partyFilter.copy(balance = "debtor")
                2 -> partyFilter.copy(balance = "creditor")
                3 -> partyFilter.copy(balance = "settled")
                4 -> partyFilter.copy(sort = "balance_desc")
                5 -> partyFilter.copy(sort = "balance_asc")
                6 -> partyFilter.copy(sort = "name_asc")
                7 -> partyFilter.copy(sort = "name_desc")
                8 -> partyFilter.copy(hideZero = !partyFilter.hideZero)
                // «مسح الفلتر» بيرجّع الافتراضي: الرصيد صفر مخفي.
                else -> BackupStore.PartyFilter(kind = partyFilter.kind, hideZero = true)
            }
            updateFilterChip()
            saveFilter()
            reload()
        }.show()
    }

    private fun loadPage() {
        if (!::db.isInitialized || loading || exhausted) return
        loading = true
        val q = query
        val k = kind
        val gen = generation
        Thread {
            if (!filterRestored) {
                filterRestored = true
                loadFilter()
            }
            val f = partyFilter.copy(kind = k, query = q)
            val page = try {
                db.pagePartiesFiltered(offset, pageSize, f)
            } catch (e: Throwable) {
                emptyList<BackupStore.PartyRow>()
            }
            // **الملخص بيتبع الفلتر**: العدد والإجمالي لللي معروض، مش لكل الأطراف.
            val totals = try { db.partyTotalsFiltered(partyFilter.copy(kind = k, query = q)) } catch (e: Throwable) { 0.0 to 0 }
            val allCount = try { db.partyTotals(k).second } catch (e: Throwable) { 0 }
            runOnUiThread {
                if (gen != generation) return@runOnUiThread
                for (r in page) {
                    val side = if (r.balance > 0) "مديونية" else if (r.balance < 0) "رصيد له" else "متصفّي"
                    lines.add("${r.name}\u0001${Tokens.money(r.balance)} · $side" + (r.phone?.let { " · " + Tokens.ltr(PhoneNumbers.normalize(it)) } ?: ""))
                    ids.add(r.id)
                }
                adapter.notifyDataSetChanged()
                offset += page.size
                if (page.size < pageSize) exhausted = true
                loading = false
                if (pendingReload) {
                    pendingReload = false
                    reload()
                    return@runOnUiThread
                }
                updateFilterChip()
                val label = if (k == "customer") "عملاء" else "موردين"
                stats.text = "$label: ${totals.second} · إجمالي الأرصدة ${Tokens.money(totals.first)}"
                if (lines.isEmpty()) {
                    // **الفرق بين «مفيش ولا واحد» و«الفلتر مخفي اللي رصيدهم صفر»** (٢ يناير ٢٠٢٧):
                    // الشاشة الفاضية كانت بتقول «مفيش نتايج للفلتر» في الحالتين، فالمستخدم ما
                    // يعرفش إن فيه ناس موجودة ومخفيين.
                    empty.text = when {
                        allCount == 0 -> "مفيش $label لسه"
                        partyFilter.hideZero && q == null ->
                            "مفيش $label برصيد غير صفر — فيه أطراف رصيدها صفر مخفية. غيّر الفلتر من فوق."
                        else -> "مفيش نتايج للفلتر أو البحث ده"
                    }
                }
                // **النزول على الطرف الجديد**: بندوّر عليه في الصفحات المحمّلة، ولو لسه ما
                // وصلش بنكمّل تحميل لحد ما يظهر أو الصفحات تخلص.
                val want = scrollToId
                if (want != null) {
                    val idx = ids.indexOf(want)
                    if (idx >= 0) {
                        list.setSelection(idx)
                        scrollToId = null
                    } else if (!exhausted && page.isNotEmpty()) {
                        loadPage()
                    }
                }
            }
        }.start()
    }

    /** مجموع أرصدة وعدد الأطراف اللي عليها نفس الفلتر والبحث — نفس شرط `partyWhere` في BackupStore. */
    private fun filteredTotals(f: BackupStore.PartyFilter): Pair<Double, Int> {
        val where = ArrayList<String>()
        val args = ArrayList<Any?>()
        where.add("kind = ?")
        args.add(f.kind)
        when (f.balance) {
            "debtor" -> where.add("COALESCE(balance,0) > 0.004")
            "creditor" -> where.add("COALESCE(balance,0) < -0.004")
            "settled" -> where.add("ABS(COALESCE(balance,0)) <= 0.004")
        }
        if (f.hideZero) where.add("ABS(COALESCE(balance,0)) > 0.004")
        val q = f.query?.trim().orEmpty()
        if (q.isNotEmpty()) {
            where.add("(name LIKE ? OR phone LIKE ?)")
            args.add("%$q%"); args.add("%$q%")
        }
        val r = db.sql.query(
            "SELECT COALESCE(SUM(balance),0), COUNT(*) FROM parties WHERE " + where.joinToString(" AND "),
            args,
        ).firstOrNull()
        return ((r?.get(0) as? Number)?.toDouble() ?: 0.0) to ((r?.get(1) as? Number)?.toInt() ?: 0)
    }
}
