package com.almandoub.nativeapp

import android.content.Intent
import android.os.SystemClock
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView

/**
 * **قايمة الطلبيات أو عروض الأسعار**: الأحدث الأول، والمفتوحة فوق، وكل حالة بمجموعة عنوانها
 * وعددها ولونها — زي ما مينا طلب (مفتوحة · اتحوّلت لفاتورة · ملغية).
 *
 * الشاشة واحدة للنوعين: اللي بيفرّقهم `DocKind` (الجدول والاسم واللون) — فمفيش شاشتين
 * بيتفرّقوا مع الوقت.
 */
class DocumentsActivity : ChildActivity() {

    private lateinit var docs: DocStore
    private lateinit var list: ListView
    private lateinit var adapter: ArrayAdapter<String>
    private lateinit var header: TextView
    private lateinit var empty: TextView

    private val lines = ArrayList<String>()
    private val ids = ArrayList<String>()
    private val kinds = ArrayList<String>()
    private var query: String? = null
    private val pageSize = 50
    private var loading = false
    private var exhausted = false
    private var firstResume = true
    /** رقم التحميل: أي تحميل قديم بيرجع بعد بحث جديد بيتشال بدل ما يكرر سطور. */
    private var generation = 0

    private val kind: DocKind by lazy { DocKind.of(intent.getStringExtra("kind")) }

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        // **بوابة الشاشة بنوعها**: الطلبات بـ`orders`، وعروض الأسعار بـ`price_lists` —
        // نفس مفاتيح البلاطات، بس الشاشة نفسها مقفولة كمان (مش البلاطة بس).
        val gateKey = if (kind == DocKind.ORDER) "orders" else "price_lists"
        if (StoreInfo.blocked(this, gateKey, kind.label)) return
        try {
            buildUi()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    /** أي تحويل أو تعديل في شاشة تانية لازم يبان هنا لما نرجع. */
    override fun onResume() {
        super.onResume()
        if (firstResume) {
            firstResume = false
            return
        }
        if (::adapter.isInitialized) reset()
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val store = AndroidDb.get(this)
        docs = DocStore(store.sql, store)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setBackgroundColor(if (kind == DocKind.ORDER) Tokens.docOrderBg else Tokens.docQuoteBg)
        }
        header = TextView(this).apply {
            text = kind.listTitle
            textSize = Tokens.label
            setTextColor(Tokens.textMuted)
            setPadding(dp(16), dp(10), dp(16), dp(6))
        }
        root.addView(header)

        val search = Tokens.field(this).apply {
            hint = "ابحث بالرقم أو اسم الطرف"
            textSize = 14f
            setPadding(dp(16), dp(8), dp(16), dp(8))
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

        root.addView(Tokens.action(this, "+ ${kind.label} جديدة", primary = true).apply {
            setOnClickListener {
                startActivity(Intent(this@DocumentsActivity, NewDocumentActivity::class.java).putExtra("kind", kind.table))
            }
        })

        empty = TextView(this).apply {
            textSize = 14f
            setTextColor(Tokens.textMuted)
            gravity = Gravity.CENTER
            setPadding(dp(24), dp(48), dp(24), dp(24))
            visibility = View.GONE
        }
        root.addView(empty, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f))

        list = ListView(this).apply { setBackgroundColor(android.graphics.Color.TRANSPARENT); divider = null; dividerHeight = 0 }
        list.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        list.setPadding(dp(8), 0, dp(8), dp(58 + 16))
        list.clipToPadding = false

        adapter = object : ArrayAdapter<String>(this, android.R.layout.simple_list_item_2, android.R.id.text1, lines) {
            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val parts = lines[position].split("\u0001")
                val isHeader = kinds[position] == "head"
                val wrap = LinearLayout(this@DocumentsActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    setPadding(dp(8), dp(3), dp(8), dp(3))
                }
                if (isHeader) {
                    // **عنوان المجموعة**: الاسم والعدد، بلون الحالة — مش سطر عادي في القايمة.
                    wrap.addView(TextView(this@DocumentsActivity).apply {
                        text = parts[0]
                        textSize = Tokens.label
                        setTypeface(Fonts.weight(this@DocumentsActivity, Fonts.BOLD))
                        setTextColor(statusColor(parts.getOrNull(1) ?: "open"))
                        setPadding(dp(4), dp(8), dp(4), dp(4))
                    })
                    return wrap
                }
                val card = LinearLayout(this@DocumentsActivity).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    gravity = Gravity.CENTER_VERTICAL
                }
                Tokens.cardify(card)
                val status = parts.getOrNull(3).orEmpty().ifBlank { "open" }
                val right = LinearLayout(this@DocumentsActivity).apply { orientation = LinearLayout.VERTICAL }
                right.addView(TextView(this@DocumentsActivity).apply {
                    text = parts.getOrNull(1).orEmpty().ifBlank { "بدون طرف" }
                    textSize = 15f
                    setTextColor(Tokens.textPrimary)
                    setTypeface(Fonts.weight(this@DocumentsActivity, Fonts.BOLD))
                    maxLines = 2
                })
                val meta = LinearLayout(this@DocumentsActivity).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    gravity = Gravity.START
                    setPadding(0, dp(4), 0, 0)
                }
                meta.addView(Tokens.pill(this@DocumentsActivity, statusLabel(status), statusColor(status)))
                meta.addView(TextView(this@DocumentsActivity).apply {
                    text = " " + Tokens.ltr(parts.getOrNull(0).orEmpty()) +
                        (if (parts.getOrNull(5).orEmpty().isNotBlank()) " · " + Tokens.ltr(parts[5]) else "") +
                        " · " + dateText(parts.getOrNull(4).orEmpty())
                    textSize = Tokens.caption
                    setTextColor(Tokens.textMuted)
                })
                right.addView(meta)
                card.addView(right, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))

                card.addView(TextView(this@DocumentsActivity).apply {
                    text = Tokens.money(Tokens.parseNumber(parts.getOrNull(2)) ?: 0.0)
                    textSize = Tokens.statNumber
                    setTextColor(Tokens.textPrimary)
                    setTypeface(Fonts.weight(this@DocumentsActivity, Fonts.BLACK))
                    gravity = Gravity.END
                })
                wrap.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
                return wrap
            }
        }
        list.adapter = adapter
        list.setOnItemClickListener { _, _, position, _ ->
            // **عنوان المجموعة مش مستند**: معرّفه فاضي، والدوس عليه ما يفتحش شاشة فاضية.
            val id = ids.getOrNull(position)?.takeIf { it.isNotBlank() } ?: return@setOnItemClickListener
            startActivity(Intent(this, DocumentActivity::class.java).putExtra("id", id))
        }
        list.setOnScrollListener(object : android.widget.AbsListView.OnScrollListener {
            override fun onScrollStateChanged(view: android.widget.AbsListView?, state: Int) {}
            override fun onScroll(view: android.widget.AbsListView?, first: Int, visible: Int, total: Int) {
                if (!loading && !exhausted && first + visible >= total - 4) load()
            }
        })
        root.addView(list)
        list.emptyView = empty
        setContentView(root)
        reset()
    }

    private fun statusLabel(status: String): String = when (status) {
        "done" -> "اتحوّلت لفاتورة"
        "canceled" -> "ملغية"
        else -> "مفتوحة"
    }

    /** لون الحالة: كهرماني مفتوحة · أخضر اتحوّلت · رمادي ملغية (نفس قرار مينا). */
    private fun statusColor(status: String): Int = when (status) {
        "done" -> Tokens.positive
        "canceled" -> Tokens.textMuted
        else -> Tokens.warningDark
    }

    private fun reset() {
        generation++
        lines.clear(); ids.clear(); kinds.clear()
        adapter.notifyDataSetChanged()
        exhausted = false
        loading = false
        // **العنوان بيقول الأعداد قبل ما تنزل القايمة** — عشان المستخدم يعرف اللي فاضل من غير سحب.
        // والأعداد على نفس البحث: «مفتوحة ١٢» والمعروض سطر واحد كان عيب.
        Thread {
            val counts = docs.statusCounts(kind, query)
            val total = docs.count(kind, query)
            val text = buildString {
                append(kind.listTitle)
                append(" · ")
                append(total)
                for ((status, n, _) in counts.sortedBy { if (it.first == "open") 0 else if (it.first == "done") 1 else 2 }) {
                    if (n == 0) continue
                    append(" · ")
                    append(statusLabel(status))
                    append(" ")
                    append(n)
                }
            }
            runOnUiThread { header.text = text }
        }.start()
        load()
    }

    private fun load() {
        if (loading || exhausted) return
        loading = true
        val offset = ids.size
        val gen = generation
        Thread {
            val rows = docs.page(kind, offset, pageSize, query)
            val counts = docs.statusCounts(kind, query).associate { it.first to it.second }
            val all = docs.count(kind, null)
            runOnUiThread {
                if (gen != generation) return@runOnUiThread
                var lastGroup: String? = null
                for (r in rows) {
                    if (r.status != lastGroup) {
                        val count = counts[r.status] ?: 0
                        lines.add(statusLabel(r.status) + " · " + count + "\u0001" + r.status)
                        ids.add("")
                        kinds.add("head")
                        lastGroup = r.status
                    }
                    lines.add(
                        listOf(
                            r.number,
                            r.partyName,
                            r.total.toString(),
                            r.status,
                            r.day.ifBlank { r.createdAt },
                            r.invoiceNumber ?: "",
                        ).joinToString("\u0001")
                    )
                    ids.add(r.id)
                    kinds.add("row")
                }
                if (rows.size < pageSize) exhausted = true
                adapter.notifyDataSetChanged()
                loading = false
                if (lines.isEmpty()) {
                    empty.text = if (all == 0) "مفيش ${kind.listTitle} لسه" else "مفيش نتايج للبحث ده"
                }
            }
        }.start()
    }
}
