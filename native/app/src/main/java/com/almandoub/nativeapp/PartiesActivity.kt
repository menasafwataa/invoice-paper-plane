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

        val search = EditText(this).apply {
            hint = "ابحث بالاسم أو التليفون"
            textSize = 14f
            setPadding(16, 8, 16, 8)
        }
        root.addView(search)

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
                    lines.add("${r.name}\u0001${String.format(java.util.Locale.US, "%,.2f", r.balance)} · $side" + (r.phone?.let { " · " + Tokens.ltr(it) } ?: ""))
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
                stats.text = "$label: ${totals.second} · إجمالي الأرصدة ${String.format(java.util.Locale.US, "%,.2f", totals.first)}"
            }
        }.start()
    }
}
