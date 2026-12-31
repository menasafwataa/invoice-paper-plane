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
    private lateinit var adapter: ArrayAdapter<String>

    private val lines = ArrayList<String>()
    private val ids = ArrayList<String>()
    private var offset = 0
    private var loading = false
    private var exhausted = false
    private var query: String? = null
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

        val search = EditText(this).apply {
            hint = "ابحث باسم الصنف أو الكود"
            textSize = 14f
            setPadding(16, 8, 16, 8)
        }
        root.addView(search)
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
                val value = Regex("-?[0-9,]+(\\.[0-9]+)?").find(qty)?.value?.replace(",", "")?.toDoubleOrNull()
                row.addView(TextView(this@InventoryActivity).apply {
                    text = qty
                    textSize = Tokens.rowNumber
                    setTypeface(Fonts.weight(this@InventoryActivity, Fonts.BLACK))
                    setTextColor(
                        when {
                            value == null -> Tokens.textMuted
                            value < 0 -> Tokens.negative
                            value < 5 -> Tokens.warning
                            else -> Tokens.textPrimary
                        }
                    )
                    setPadding(0, 4, 0, 0)
                })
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

    private fun loadPage() {
        if (!::db.isInitialized || loading || exhausted) return
        loading = true
        val q = query
        Thread {
            val page = try { db.itemsPage(offset, pageSize, q) } catch (e: Throwable) { emptyList<BackupStore.ItemRow>() }
            runOnUiThread {
                for (r in page) {
                    val status = r.status
                    val flag = if (status.isEmpty()) "" else " · $status"
                    // **رقم كمية واحد**: المعروض. المخزّن بيظهر بس لو مختلف عنه، وبعنوانه.
                    val shownQty = "${fmt(r.onHand)} ${r.unit ?: ""}".trim()
                    // **رقم واحد في القايمة**: المعروض. المخزّن تفصيل بيتشاف في كارت الصنف، مش في السطر.
                    val storedNote = ""
                    lines.add("${r.name}\u0001$shownQty$storedNote$flag")
                    ids.add(r.id)
                }
                adapter.notifyDataSetChanged()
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
