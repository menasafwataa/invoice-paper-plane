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
    private lateinit var customersBtn: Button
    private lateinit var suppliersBtn: Button
    private lateinit var adapter: ArrayAdapter<String>

    private val lines = ArrayList<String>()
    private val ids = ArrayList<String>()
    private var offset = 0
    private var loading = false
    private var exhausted = false
    private var query: String? = null
    private var kind = "customer"
    private val pageSize = 50
    private val t0 = SystemClock.uptimeMillis()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try { buildUi() } catch (e: Throwable) {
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

        val tabs = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(12, 0, 12, 0) }
        customersBtn = Button(this).apply { text = "العملاء" }
        suppliersBtn = Button(this).apply { text = "الموردين" }
        customersBtn.setOnClickListener { switchKind("customer") }
        suppliersBtn.setOnClickListener { switchKind("supplier") }
        tabs.addView(customersBtn)
        tabs.addView(suppliersBtn)
        tabs.addView(Button(this).apply {
            text = "+ جديد"
            setOnClickListener { addParty() }
        })
        root.addView(tabs)

        val search = EditText(this).apply {
            hint = "ابحث بالاسم أو التليفون"
            textSize = 14f
            setPadding(16, 8, 16, 8)
        }
        root.addView(search)

        list = ListView(this)
        list.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        root.addView(list)

        adapter = object : ArrayAdapter<String>(this, android.R.layout.simple_list_item_2, android.R.id.text1, lines) {
            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val v = super.getView(position, convertView, parent) as android.widget.TwoLineListItem
                val parts = lines[position].split("\u0001")
                v.text1.text = parts.getOrNull(0).orEmpty()
                v.text1.textSize = 16f
                v.text2.text = parts.getOrNull(1).orEmpty()
                v.text2.textSize = 13f
                return v
            }
        }
        list.adapter = adapter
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
        startActivity(
            android.content.Intent(this, PartyEditActivity::class.java).putExtra("kind", kind)
        )
    }

    private fun switchKind(k: String) {
        if (kind == k) return
        kind = k
        reload()
    }

    private var firstResume = true
    private var pendingReload = false

    /** نفس قاعدة القايمة: الأرصدة بتتغيّر بعد أي فاتورة، فرجوع الشاشة بيعيد أول صفحة. */
    override fun onResume() {
        super.onResume()
        if (firstResume) {
            firstResume = false
            return
        }
        try {
            if (loading) pendingReload = true else reload()
        } catch (ignored: Throwable) {
        }
    }

    private fun reload() {
        lines.clear(); ids.clear(); adapter.notifyDataSetChanged()
        offset = 0; exhausted = false
        loadPage()
    }

    private fun loadPage() {
        if (!::db.isInitialized || loading || exhausted) return
        loading = true
        val q = query
        val k = kind
        Thread {
            val page = try { db.partiesPage(offset, pageSize, k, q) } catch (e: Throwable) { emptyList<BackupStore.PartyRow>() }
            val totals = try { db.partyTotals(k) } catch (e: Throwable) { 0.0 to 0 }
            runOnUiThread {
                for (r in page) {
                    val side = if (r.balance > 0) "مديونية" else if (r.balance < 0) "رصيد له" else "متصفّي"
                    lines.add("${r.name}\u0001${String.format(java.util.Locale.US, "%,.2f", r.balance)} · $side" + (r.phone?.let { " · $it" } ?: ""))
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
                val label = if (k == "customer") "عملاء" else "موردين"
                stats.text = "$label: ${totals.second} · إجمالي الأرصدة ${String.format(java.util.Locale.US, "%,.2f", totals.first)} · فتح ${SystemClock.uptimeMillis() - t0} مللي"
            }
        }.start()
    }
}
