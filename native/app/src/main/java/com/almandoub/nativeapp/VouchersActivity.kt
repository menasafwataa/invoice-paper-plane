package com.almandoub.nativeapp

import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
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

/**
 * **قايمة السندات**: الأحدث الأول، والبحث بالرقم أو اسم الطرف.
 * الألوان وظيفية: تيل = فلوس داخلة الحركة دي، كورال = فلوس خارجة.
 */
class VouchersActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var list: ListView
    private lateinit var adapter: ArrayAdapter<String>
    private val lines = ArrayList<String>()
    private val ids = ArrayList<String>()
    private var query: String? = null
    /** **فلتر السندات محفوظ**: قبض/صرف والترتيب. */
    private var voucherFilter = BackupStore.VoucherFilter()
    private var filterChip: TextView? = null
    private var filterRestored = false
    private val pageSize = 50
    private var loading = false
    /**
     * **جيل التحميل**: كل بحث/فلتر جديد بيزوّد الرقم، وكل نتيجة بترجع من ثريد قديم بتتشال.
     * قبل كده: تكتب بحث والقايمة لسه بتحمّل يبقى `load()` كانت بترجع على طول (loading = true)
     * والبحث الجديد ما بيتنفّذش خالص، والقايمة تفضل قديمة لحد ما تعمل سكرول.
     */
    private var generation = 0
    /** خلصت السندات كلها — مفيش صفحة تانية تتطلب. */
    private var exhausted = false
    private lateinit var empty: TextView
    /** **عدّاد فوق القايمة** — لازم يعدّ المفلتر مش كل السندات (عيب ١١٠). */
    private lateinit var head: TextView

    override fun onResume() {
        super.onResume()
        // **آخر شاشة** — البرنامج بيرجع هنا لما يتفتح تاني.
        StoreInfo.setLastScreen(this, "vouchers")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **`collections`**: السندات هي التحصيل والصرف — بتتفتح بمفتاحها مش بمفتاح المخزون.
        if (StoreInfo.blocked(this, "collections", "التحصيلات والسندات")) return
        try { buildUi() } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun buildUi() {
        db = AndroidDb.get(this)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        head = TextView(this).apply {
            text = "السندات: …"
            textSize = Tokens.caption
            setTextColor(Tokens.textMuted)
            setPadding(24, 10, 24, 6)
        }
        root.addView(head)

        val search = Tokens.field(this).apply {
            hint = "ابحث برقم السند أو اسم الطرف"
            textSize = 14f
            setPadding(16, 8, 16, 8)
            addTextChangedListener(object : TextWatcher {
                override fun afterTextChanged(s: Editable?) {
                    query = s?.toString()?.takeIf { it.isNotBlank() }
                    reset()
                }
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            })
        }
        root.addView(search)

        // **زرار الفلتر**: قبض/صرف والترتيب في SQL على كل السندات.
        val chip = TextView(this).apply {
            textSize = 13f
            setPadding(px(14), px(8), px(14), px(8))
            setTextColor(Tokens.textPrimary)
            background = Tokens.plate(this@VouchersActivity, Tokens.surface, Tokens.border)
            setOnClickListener { openFilterDialog() }
        }
        filterChip = chip
        val filterRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(px(8), px(6), px(8), px(2))
            addView(chip, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        root.addView(filterRow)

        val add = Tokens.action(this, "").apply {
            text = "+ سند جديد"
            setOnClickListener { startActivity(Intent(this@VouchersActivity, VoucherActivity::class.java)) }
        }
        root.addView(add)

        // **حالة فاضية**: سطر بيقول «مفيش سندات» أو «مفيش نتايج للبحث ده» بدل قايمة بيضا ساكتة.
        empty = TextView(this).apply {
            textSize = Tokens.body
            setTextColor(Tokens.textMuted)
            gravity = android.view.Gravity.CENTER
            setPadding(24, 24, 24, 24)
            visibility = View.GONE
        }
        root.addView(empty, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        list = ListView(this).apply { setBackgroundColor(Tokens.bg); divider = null; dividerHeight = 0 }
        list.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        adapter = object : ArrayAdapter<String>(this, android.R.layout.simple_list_item_2, android.R.id.text1, lines) {
            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val row = (convertView as? LinearLayout) ?: LinearLayout(this@VouchersActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    setPadding(24, 14, 24, 14)
                }
                val p = lines[position].split("\u0001")
                row.removeAllViews()
                Tokens.cardify(row)
                row.addView(TextView(this@VouchersActivity).apply {
                    text = p.getOrNull(0).orEmpty()
                    textSize = Tokens.body
                    setTypeface(Fonts.weight(this@VouchersActivity, Fonts.BOLD))
                    setTextColor(Tokens.textPrimary)
                })
                val amount = p.getOrNull(2)?.toDoubleOrNull() ?: 0.0
                // **اللون من أثر السند مش من اسم الاتجاه**: سالب = فلوس دخلت (تيل)، موجب = خرجت (كورال).
                val delta = p.getOrNull(5)?.toDoubleOrNull() ?: 0.0
                val isIn = delta < 0
                row.addView(TextView(this@VouchersActivity).apply {
                    text = p.getOrNull(1).orEmpty()
                    textSize = Tokens.rowNumber
                    setTypeface(Fonts.weight(this@VouchersActivity, Fonts.BLACK))
                    setTextColor(if (isIn) Tokens.accent else Tokens.negative)
                    setPadding(0, 4, 0, 0)
                })
                row.addView(TextView(this@VouchersActivity).apply {
                    text = dateText(p.getOrNull(4).orEmpty()) + (if (amount == 0.0) "" else "")
                    textSize = Tokens.caption
                    setTextColor(Tokens.textMuted)
                })
                return row
            }
        }
        Tokens.spacedList(list)
        list.adapter = adapter
        list.setOnItemClickListener { _, _, position, _ ->
            val id = ids.getOrNull(position) ?: return@setOnItemClickListener
            startActivity(Intent(this, VoucherActivity::class.java).putExtra("id", id))
        }
        list.setOnScrollListener(object : android.widget.AbsListView.OnScrollListener {
            override fun onScrollStateChanged(view: android.widget.AbsListView?, state: Int) {}
            override fun onScroll(view: android.widget.AbsListView?, first: Int, visible: Int, count: Int) {
                if (!loading && first + visible >= count - 5) load()
            }
        })
        list.emptyView = empty
        root.addView(list)
        setContentView(root)
        updateEmpty()
        load()
    }

    private fun px(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun loadFilter() {
        try {
            val raw = db.setting("filter:vouchers") ?: return
            val parts = raw.split("|")
            voucherFilter = voucherFilter.copy(
                direction = parts.getOrNull(0)?.ifBlank { null },
                sort = parts.getOrNull(1)?.ifBlank { "date_desc" } ?: "date_desc",
            )
        } catch (ignored: Throwable) {
        }
    }

    private fun saveFilter() {
        try {
            db.setSetting("filter:vouchers", (voucherFilter.direction ?: "") + "|" + voucherFilter.sort)
        } catch (ignored: Throwable) {
        }
    }

    private fun updateFilterChip() {
        val parts = ArrayList<String>()
        when (voucherFilter.direction) {
            "in" -> parts.add("قبض")
            "out" -> parts.add("صرف")
        }
        when (voucherFilter.sort) {
            "date_asc" -> parts.add("الأقدم أولًا")
            "amount_desc" -> parts.add("المبلغ الأكبر")
            "amount_asc" -> parts.add("المبلغ الأصغر")
            "name_asc" -> parts.add("الاسم من الألف للياء")
        }
        filterChip?.text = if (parts.isEmpty()) "فلتر" else "فلتر: " + parts.joinToString(" · ")
    }

    private fun openFilterDialog() {
        val options = arrayOf(
            "كل السندات", "قبض", "صرف",
            "الأحدث أولًا", "الأقدم أولًا", "المبلغ الأكبر", "المبلغ الأصغر", "الاسم من الألف للياء", "مسح الفلتر",
        )
        Tokens.dialog(this).setItems(options) { _, which ->
            voucherFilter = when (which) {
                0 -> voucherFilter.copy(direction = null)
                1 -> voucherFilter.copy(direction = "in")
                2 -> voucherFilter.copy(direction = "out")
                3 -> voucherFilter.copy(sort = "date_desc")
                4 -> voucherFilter.copy(sort = "date_asc")
                5 -> voucherFilter.copy(sort = "amount_desc")
                6 -> voucherFilter.copy(sort = "amount_asc")
                7 -> voucherFilter.copy(sort = "name_asc")
                else -> BackupStore.VoucherFilter()
            }
            updateFilterChip()
            saveFilter()
            reset()
        }.show()
    }

    private fun reset() {
        generation++
        lines.clear(); ids.clear(); adapter.notifyDataSetChanged()
        exhausted = false
        loading = false
        updateEmpty()
        load()
    }

    /** نص الحالة الفاضية: مفيش سندات خالص، ولا مفيش نتايج للبحث/الفلتر اللي عليه. */
    private fun updateEmpty() {
        if (::empty.isInitialized.not()) return
        empty.text = when {
            ids.isNotEmpty() -> ""
            query != null -> "مفيش نتايج للبحث «$query» — جرّب رقم سند أو اسم تاني."
            voucherFilter.direction != null || voucherFilter.sort != "date_desc" ->
                "مفيش سندات بالفلتر ده — جرّب «مسح الفلتر»."
            else -> "مفيش سندات لسه — أول سند من «+ سند جديد»."
        }
    }

    private fun load() {
        if (loading || exhausted) return
        loading = true
        val offset = ids.size
        val gen = generation
        Thread {
            if (!filterRestored) {
                filterRestored = true
                loadFilter()
            }
            // **العدّاد بنفس الفلتر والبحث** (عيب ١١٠): كان `countVouchers()` = كل سندات الشركة،
            // فالمستخدم يفلتر لـ١٢ سند والرقم فوق يفضل ٢٤٤٤. الحساب هنا مع الصفحة، مش في الشاشة.
            val total = try {
                db.countVouchersFiltered(voucherFilter.copy(query = query))
            } catch (e: Throwable) {
                -1
            }
            val rows = db.pageVouchersFiltered(offset, pageSize, voucherFilter.copy(query = query))
            runOnUiThread {
                // **نتيجة من جيل قديم**: البحث اتغيّر وهي في السكة — ما تتحطش في القايمة.
                if (gen != generation) return@runOnUiThread
                for (r in rows) {
                    ids.add(r.id)
                    val label = if (r.number.isBlank()) "سند" else "سند ${Tokens.ltr(r.number)}"
                    val party = if (r.partyName.isBlank()) "بدون طرف" else r.partyName
                    val amount = Tokens.money(r.amount)
                    lines.add("$label · $party\u0001$amount\u0001${r.amount}\u0001${r.direction}\u0001${r.day}\u0001${r.delta}")
                }
                if (rows.size < pageSize) exhausted = true
                adapter.notifyDataSetChanged()
                if (total >= 0) head.text = "السندات: $total"
                updateFilterChip()
                updateEmpty()
                loading = false
            }
        }.start()
    }
}
