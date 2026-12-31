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
    private val pageSize = 50
    private var loading = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try { buildUi() } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun buildUi() {
        db = AndroidDb.get(this)
        val root = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val head = TextView(this).apply {
            text = "السندات: ${db.countVouchers()}"
            textSize = Tokens.caption
            setTextColor(Tokens.textMuted)
            setPadding(24, 10, 24, 6)
        }
        root.addView(head)

        val search = EditText(this).apply {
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

        val add = Button(this).apply {
            text = "+ سند جديد"
            setOnClickListener { startActivity(Intent(this@VouchersActivity, VoucherActivity::class.java)) }
        }
        root.addView(add)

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
        root.addView(list)
        setContentView(root)
        load()
    }

    private fun reset() {
        lines.clear(); ids.clear(); adapter.notifyDataSetChanged()
        load()
    }

    private fun load() {
        if (loading) return
        loading = true
        val offset = ids.size
        Thread {
            val rows = db.vouchersPage(offset, pageSize, query)
            runOnUiThread {
                for (r in rows) {
                    ids.add(r.id)
                    val label = if (r.number.isBlank()) "سند" else "سند ${r.number}"
                    val party = if (r.partyName.isBlank()) "بدون طرف" else r.partyName
                    val amount = String.format(java.util.Locale.US, "%,.2f", r.amount)
                    lines.add("$label · $party\u0001$amount\u0001${r.amount}\u0001${r.direction}\u0001${r.day}\u0001${r.delta}")
                }
                adapter.notifyDataSetChanged()
                loading = false
            }
        }.start()
    }
}
