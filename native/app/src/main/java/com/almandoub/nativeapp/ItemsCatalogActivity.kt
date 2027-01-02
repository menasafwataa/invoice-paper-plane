package com.almandoub.nativeapp

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.BaseAdapter
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView

/**
 * **كتالوج الأصناف** — شاشة واحدة بمدخلين (قرار الوالد ٢ يناير ٢٠٢٧):
 * بلاطة «الأصناف» بتفتحها عادية، وبلاطة «بحث الأصناف» بتفتحها وخانة البحث فوكس ومكتوب فيها
 * «امسح الباركود أو اكتب اسم الصنف أو كوده» — **نفس الكود، مفيش شاشتين يتفرّقوا بعد شهر**.
 *
 * **مش المخزون**: مفيش أعمدة كميات هنا. الأعمدة: الكود · الاسم · الوحدة · القسم، والدوس على
 * صنف بيفتح كارت الصنف (`ItemActivity`). المخزون له شاشته.
 *
 * **نفس مصدر المخزون**: القراءة من `pageItemsFiltered` — نفس الاستعلام اللي شاشة المخزون
 * بتقرا منه، فالصنف بيطلع بنفس الاسم والكود في الشاشتين.
 */
class ItemsCatalogActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var list: ListView
    private lateinit var empty: TextView
    private val rows = ArrayList<BackupStore.ItemRow>()
    private val adapter = CatalogAdapter()

    private var offset = 0
    private var loading = false
    private var exhausted = false
    private var query: String? = null
    private var generation = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        db = AndroidDb.get(this)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }

        val head = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(16, 12, 16, 4)
        }
        head.addView(
            TextView(this).apply {
                text = "الأصناف"
                textSize = 18f
                setTextColor(Tokens.textPrimary)
                setTypeface(Fonts.weight(this@ItemsCatalogActivity, Fonts.BOLD))
                setPadding(0, 0, 0, 6)
            },
        )

        lateinit var search: Tokens.SearchBox
        search = Tokens.searchWithScan(
            this,
            "امسح الباركود أو اكتب اسم الصنف أو كوده",
        ) {
            // **زرار الكاميرا**: بيقرا الباركود وبيلزقه في نفس خانة البحث (نفس بوابة المسح).
            scanBarcodeInto { code ->
                search.field.setText(code)
            }
        }
        head.addView(search.view)
        root.addView(head, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        empty = TextView(this).apply {
            textSize = 14f
            setTextColor(Tokens.textMuted)
            gravity = android.view.Gravity.CENTER
            setPadding(24, 48, 24, 24)
            text = "مفيش أصناف"
        }
        root.addView(empty, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))

        list = ListView(this).apply { divider = null; dividerHeight = 0 }
        list.adapter = adapter
        list.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        list.setOnItemClickListener { _, _, position, _ ->
            rows.getOrNull(position)?.let { row ->
                startActivity(Intent(this, ItemActivity::class.java).putExtra("id", row.id))
            }
        }
        list.setOnScrollListener(object : android.widget.AbsListView.OnScrollListener {
            override fun onScrollStateChanged(view: android.widget.AbsListView?, state: Int) {}
            override fun onScroll(view: android.widget.AbsListView?, first: Int, visible: Int, total: Int) {
                if (!loading && !exhausted && first + visible >= total - 5) loadPage()
            }
        })
        root.addView(list)

        setContentView(root)
        search.field.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) {}
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {
                val text = s?.toString()?.trim().orEmpty()
                if (text == (query ?: "")) return
                query = text.ifBlank { null }
                reload()
            }
        })

        // **مدخل «بحث الأصناف»**: نفس الشاشة، بس المؤشر جوه الخانة والكيبورد مفتوح.
        if (intent.getBooleanExtra("search", false)) {
            search.field.requestFocus()
            val imm = getSystemService(android.content.Context.INPUT_METHOD_SERVICE) as android.view.inputmethod.InputMethodManager
            imm.showSoftInput(search.field, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT)
        }

        reload()
    }

    private fun reload() {
        generation++
        offset = 0
        exhausted = false
        rows.clear()
        adapter.notifyDataSetChanged()
        empty.visibility = View.GONE
        loadPage()
    }

    private fun loadPage() {
        if (loading || exhausted) return
        loading = true
        // **مؤشر الانتظار** (ob-108): الشاشة كانت بتفضل ساكتة طول الخيط — المستخدم يفتكرها علّقت.
        // ولو الفهرس بيتبني دلوقتي، السطر بيقول ده بالكلام وعدد الأصناف.
        if (rows.isEmpty()) {
            empty.text = if (ItemIndexWarmer.preparing) {
                "بجهّز البحث… (" + (if (ItemIndexWarmer.total > 0) ItemIndexWarmer.total else 0) + " صنف)"
            } else {
                "بيدور…"
            }
            empty.visibility = View.VISIBLE
        }
        val gen = generation
        val q = query
        val skip = offset
        Thread {
            val page = try {
                db.pageItemsFiltered(
                    skip,
                    PAGE,
                    BackupStore.ItemFilter(query = q, sort = "name"),
                )
            } catch (e: Throwable) {
                emptyList()
            }
            runOnUiThread {
                if (gen != generation || isFinishing) return@runOnUiThread
                loading = false
                offset = skip + page.size
                if (page.size < PAGE) exhausted = true
                rows.addAll(page)
                adapter.notifyDataSetChanged()
                if (rows.isEmpty()) empty.text = "مفيش أصناف"
                empty.visibility = if (rows.isEmpty()) View.VISIBLE else View.GONE
            }
        }.start()
    }

    /** صف الصنف: الكود والاسم يمين، الوحدة والقسم شمال — مفيش أي رقم مخزون هنا. */
    private inner class CatalogAdapter : BaseAdapter() {
        override fun getCount() = rows.size
        override fun getItem(position: Int) = rows[position]
        override fun getItemId(position: Int) = position.toLong()

        override fun getView(position: Int, convertView: View?, parent: ViewGroup?): View {
            val row = rows[position]
            val card = LinearLayout(this@ItemsCatalogActivity).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                background = Tokens.plate(this@ItemsCatalogActivity, Tokens.surface, Tokens.border)
                setPadding(14, 10, 14, 10)
                layoutParams = LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                ).apply { setMargins(10, 4, 10, 4) }
            }
            val right = LinearLayout(this@ItemsCatalogActivity).apply { orientation = LinearLayout.VERTICAL }
            right.addView(
                TextView(this@ItemsCatalogActivity).apply {
                    text = row.name
                    textSize = 15f
                    setTextColor(Tokens.textPrimary)
                    setTypeface(Fonts.weight(this@ItemsCatalogActivity, Fonts.BOLD))
                    maxLines = 2
                },
            )
            val sub = ArrayList<String>()
            row.code?.takeIf { it.isNotBlank() }?.let { sub.add("كود " + Tokens.ltr(it)) }
            row.category?.takeIf { it.isNotBlank() }?.let { sub.add(it) }
            if (row.stopped) sub.add("موقوف")
            if (sub.isNotEmpty()) {
                right.addView(
                    TextView(this@ItemsCatalogActivity).apply {
                        text = sub.joinToString(" · ")
                        textSize = 12f
                        setTextColor(Tokens.textSecondary)
                    },
                )
            }
            card.addView(right, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            card.addView(
                TextView(this@ItemsCatalogActivity).apply {
                    text = row.unit?.takeIf { it.isNotBlank() } ?: ""
                    textSize = 13f
                    setTextColor(Tokens.textMuted)
                    gravity = android.view.Gravity.CENTER_VERTICAL
                },
            )
            return card
        }
    }

    private companion object {
        const val PAGE = 60
    }
}
