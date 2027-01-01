package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.os.Bundle
import android.os.SystemClock
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView

/** قايمة الأصناف: الرصيد المعروض لكل صنف + حالته. فتح الصنف من **اسمه** بس. */
class InventoryActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var list: ListView
    private lateinit var stats: TextView
    /** **قيمة المخزون** (#87): بالبيع وبالتكلفة والفرق — بتتحسب في القاعدة وتتعرض هنا. */
    private lateinit var valueCard: TextView
    private lateinit var adapter: ArrayAdapter<String>

    private val lines = ArrayList<String>()
    private val ids = ArrayList<String>()
    private var offset = 0
    private var loading = false
    private var exhausted = false
    private var query: String? = null
    /** **فلتر المخزون محفوظ**: الحالة (خلص/حد الطلب/فيه رصيد) والترتيب. */
    private var itemFilter = BackupStore.ItemFilter()
    private var filterChip: TextView? = null
    private var filterRestored = false
    private var total = 0
    private val pageSize = 50
    private val t0 = SystemClock.uptimeMillis()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            buildUi()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        stats = TextView(this).apply { setPadding(24, 24, 24, 8); textSize = 13f; text = "بيفتح…" }
        root.addView(stats)
        // **قيمة المخزون**: بطاقة واحدة فوق القايمة — بالبيع وبالتكلفة والفرق، والسالب لو موجود.
        valueCard = TextView(this).apply {
            setPadding(24, 4, 24, 10)
            textSize = 13f
            setTextColor(Tokens.textSecondary)
            text = "قيمة المخزون: بتحسب…"
            setOnClickListener { loadValue() }
        }
        root.addView(valueCard)
        loadValue()

        // **أيقونة الكاميرا جوّه خانة البحث**: تمسح الباركود، والنص بيتحط في الخانة ويفلتر المخزون.
        lateinit var searchBox: Tokens.SearchBox
        searchBox = Tokens.searchWithScan(this, "ابحث باسم الصنف أو الكود أو الباركود") {
            scanBarcodeInto { code -> searchBox.field.setText(code) }
        }
        val search = searchBox.field.apply { textSize = 14f }
        root.addView(searchBox.view)

        // **زرار الفلتر**: الحالة والترتيب في SQL على كل الأصناف، مش على الصفحة.
        val chip = TextView(this).apply {
            textSize = 13f
            setPadding(px(14), px(8), px(14), px(8))
            setTextColor(Tokens.textPrimary)
            background = Tokens.plate(this@InventoryActivity, Tokens.surface, Tokens.border)
            setOnClickListener { openFilterDialog() }
        }
        filterChip = chip
        val filterRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(px(8), px(6), px(8), px(2))
            addView(chip, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        root.addView(filterRow)

        root.addView(Tokens.action(this, "+ صنف جديد", primary = true).apply {
            text = "+ صنف جديد"
            setOnClickListener { startActivity(Intent(this@InventoryActivity, ItemEditActivity::class.java)) }
        })

        list = ListView(this).apply { setBackgroundColor(Tokens.bg); divider = null; dividerHeight = 0 }
        list.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        root.addView(list)

        // **صفوف المخزون بالثيم**: الاسم بحبر غامق، والكمية بلون وظيفي (كورال تحت الصفر،
        // مانجو لو الكمية قربت تخلص، حبر غير كده).
        adapter = object : ArrayAdapter<String>(this, android.R.layout.simple_list_item_2, android.R.id.text1, lines) {
            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val row = (convertView as? LinearLayout) ?: LinearLayout(this@InventoryActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    setPadding(24, 14, 24, 14)
                }
                val parts = lines[position].split("\u0001")
                row.removeAllViews()
                Tokens.cardify(row)
                row.addView(TextView(this@InventoryActivity).apply {
                    text = parts.getOrNull(0).orEmpty()
                    textSize = Tokens.body
                    setTypeface(Fonts.weight(this@InventoryActivity, Fonts.BOLD))
                    setTextColor(Tokens.textPrimary)
                })
                val qty = parts.getOrNull(1).orEmpty()
                val status = parts.getOrNull(2).orEmpty()
                val value = Regex("-?[0-9,]+(\\.[0-9]+)?").find(qty)?.value?.replace(",", "")?.toDoubleOrNull()
                val line = LinearLayout(this@InventoryActivity).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    gravity = android.view.Gravity.CENTER_VERTICAL
                    setPadding(0, 4, 0, 0)
                }
                line.addView(TextView(this@InventoryActivity).apply {
                    text = qty
                    textSize = Tokens.rowNumber
                    setTypeface(Fonts.weight(this@InventoryActivity, Fonts.BLACK))
                    setTextColor(
                        when {
                            value == null -> Tokens.textMuted
                            value < 0 -> Tokens.negative
                            else -> Tokens.textPrimary
                        }
                    )
                })
                if (status.isNotEmpty()) {
                    // **حالة على كل سطر** بلونها: خلص أحمر، تحت الحد كهرماني، متاح أخضر.
                    val tint = when (status) {
                        "خلص" -> Tokens.negative
                        "تحت الحد" -> Tokens.warning
                        else -> Tokens.accentDark
                    }
                    line.addView(Tokens.chip(this@InventoryActivity, status).apply {
                        setTextColor(tint)
                        val d = resources.displayMetrics.density
                        setPadding((8 * d).toInt(), (3 * d).toInt(), (8 * d).toInt(), (3 * d).toInt())
                        (background as? android.graphics.drawable.GradientDrawable)?.setStroke((1 * d).toInt(), tint)
                    }, LinearLayout.LayoutParams(
                        ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
                    ).apply { marginStart = (8 * resources.displayMetrics.density).toInt() })
                }
                row.addView(line)
                return row
            }
        }
        Tokens.spacedList(list)
        list.adapter = adapter
        list.setOnItemClickListener { _, _, position, _ ->
            val id = ids.getOrNull(position) ?: return@setOnItemClickListener
            startActivity(Intent(this, ItemActivity::class.java).putExtra("id", id))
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
            total = db.countItems()
            runOnUiThread { loadPage() }
        }.start()

        search.addTextChangedListener(object : TextWatcher {
            private var last = 0L
            override fun afterTextChanged(s: Editable?) {
                val now = SystemClock.uptimeMillis()
                last = now
                search.postDelayed({
                    if (last == now) {
                        query = s?.toString()?.trim()?.ifEmpty { null }
                        lines.clear(); ids.clear(); adapter.notifyDataSetChanged()
                        offset = 0; exhausted = false
                        loadPage()
                    }
                }, 250)
            }
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
    }

    private var firstResume = true
    private var pendingReload = false

    /** الكميات بتتغيّر بعد أي فاتورة، فالشاشة بترجع تحدّث أول صفحة. */
    override fun onResume() {
        super.onResume()
        StoreInfo.setLastScreen(this, "inventory")
        if (firstResume) {
            firstResume = false
            return
        }
        try {
            if (loading) {
                pendingReload = true
            } else {
                lines.clear(); ids.clear(); adapter.notifyDataSetChanged()
                offset = 0; exhausted = false
                loadPage()
            }
        } catch (ignored: Throwable) {
        }
    }

    private fun px(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun loadFilter() {
        try {
            val raw = db.setting("filter:items") ?: return
            val parts = raw.split("|")
            itemFilter = itemFilter.copy(
                status = parts.getOrNull(0)?.ifBlank { null },
                sort = parts.getOrNull(1)?.ifBlank { "name_asc" } ?: "name_asc",
            )
        } catch (ignored: Throwable) {
        }
    }

    private fun saveFilter() {
        try {
            db.setSetting("filter:items", (itemFilter.status ?: "") + "|" + itemFilter.sort)
        } catch (ignored: Throwable) {
        }
    }

    private fun updateFilterChip() {
        val parts = ArrayList<String>()
        when (itemFilter.status) {
            "out" -> parts.add("خلص")
            "low" -> parts.add("حد الطلب")
            "in" -> parts.add("فيه رصيد")
        }
        when (itemFilter.sort) {
            "qty_desc" -> parts.add("الكمية الأكبر")
            "qty_asc" -> parts.add("الكمية الأصغر")
            "name_desc" -> parts.add("الاسم ي←أ")
        }
        filterChip?.text = if (parts.isEmpty()) "فلتر" else "فلتر: " + parts.joinToString(" · ")
    }

    private fun openFilterDialog() {
        val options = arrayOf(
            "كل الأصناف", "خلص", "وصل حد الطلب", "فيه رصيد",
            "الاسم أ←ي", "الاسم ي←أ", "الكمية الأكبر", "الكمية الأصغر", "مسح الفلتر",
        )
        Tokens.dialog(this).setItems(options) { _, which ->
            itemFilter = when (which) {
                0 -> itemFilter.copy(status = null)
                1 -> itemFilter.copy(status = "out")
                2 -> itemFilter.copy(status = "low")
                3 -> itemFilter.copy(status = "in")
                4 -> itemFilter.copy(sort = "name_asc")
                5 -> itemFilter.copy(sort = "name_desc")
                6 -> itemFilter.copy(sort = "qty_desc")
                7 -> itemFilter.copy(sort = "qty_asc")
                else -> BackupStore.ItemFilter()
            }
            updateFilterChip()
            saveFilter()
            lines.clear(); ids.clear(); adapter.notifyDataSetChanged()
            offset = 0; exhausted = false
            loadPage()
        }.show()
    }

    /** قيمة المخزون في الخلفية — قراءة واحدة على كل الأصناف. */
    private fun loadValue() {
        Thread {
            val v = try {
                AndroidDb.get(this).stockValue()
            } catch (e: Throwable) {
                null
            }
            runOnUiThread {
                valueCard.text = if (v == null) {
                    "قيمة المخزون: مش قادر أقراها — دوس تاني"
                } else {
                    "قيمة المخزون: بالبيع " + Paper.money(v.saleTotal) +
                        " · بالتكلفة " + Paper.money(v.costTotal) +
                        " · الفرق " + Paper.money(v.diff) +
                        " · أصناف " + v.items +
                        (if (v.negativeCount > 0) " · ⚠ " + v.negativeCount + " صنف بالسالب (" + Paper.qtyText(v.negativeQty) + ")" else "") +
                        (if (v.uncostedCount > 0) " · " + v.uncostedCount + " صنف مالوش تكلفة" else "")
                }
            }
        }.start()
    }

    private fun loadPage() {
        if (!::db.isInitialized || loading || exhausted) return
        loading = true
        val q = query
        Thread {
            if (!filterRestored) {
                filterRestored = true
                loadFilter()
            }
            val page = try {
                db.pageItemsFiltered(offset, pageSize, itemFilter.copy(query = q))
            } catch (e: Throwable) {
                emptyList<BackupStore.ItemRow>()
            }
            runOnUiThread {
                for (r in page) {
                    val status = r.status
                    // **حالة على كل سطر** (مش سطرين بس): خلص / تحت الحد / متاح
                    val shownStatus = if (status.isNotEmpty()) status else when {
                        r.onHand <= 0 -> "خلص"
                        r.minQty > 0 && r.onHand < r.minQty -> "تحت الحد"
                        else -> "متاح"
                    }
                    // **الحالة شريحة لوحدها**: لون الكمية مش لون الحالة.
                    val flag = ""
                    // **رقم كمية واحد**: المعروض. المخزّن بيظهر بس لو مختلف عنه، وبعنوانه.
                    val shownQty = "${Paper.qtyText(r.onHand)} ${r.unit ?: ""}".trim()
                    // **رقم واحد في القايمة**: المعروض. المخزّن تفصيل بيتشاف في كارت الصنف، مش في السطر.
                    val storedNote = ""
                    // **الكود جنب الاسم**: المندوب بيدوّر بالكود اللي على العلبة.
                    val codePrefix = if (r.code.isNullOrBlank()) "" else "[" + r.code + "] "
                    lines.add("$codePrefix${r.name}\u0001$shownQty$storedNote\u0001$shownStatus")
                    ids.add(r.id)
                }
                adapter.notifyDataSetChanged()
                updateFilterChip()
                offset += page.size
                if (page.size < pageSize) exhausted = true
                loading = false
                if (pendingReload) {
                    pendingReload = false
                    lines.clear(); ids.clear(); adapter.notifyDataSetChanged()
                    offset = 0; exhausted = false
                    loadPage()
                    return@runOnUiThread
                }
                if (offset > 0 && stats.text.startsWith("بيفتح")) {
                    stats.text = "أصناف: $total"
                }
            }
        }.start()
    }
}
