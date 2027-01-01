package com.almandoub.nativeapp

import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **تعديل أسعار البيع الجماعي** (#95): كل الأصناف بسعرها الحالي، وكل سطر ليه خانة سعر.
 *
 * - **زوّد/قلّل بنسبة** على كل الأسعار اللي في الشاشة بضغطة.
 * - **سعّر على آخر سعر تاجر**: تختار عميل، وكل صنف بياخد **آخر سعر باع بيه للعميل ده**
 *   (`lastSalePricesTo`) — وده اللي المندوب بيعمله كل مرة بإيده.
 * - **احفظ**: `setSalePrices` بيكتب في صف الملف والعمود، وبيسجّل الحركة، وبيرجّع عدد اللي اتغيّر.
 *
 * **ما بيلمسش أي فاتورة قديمة**: أسعار البنود المحفوظة تاريخية — التعديل ده على كارت الصنف بس،
 * فقيمة المخزون والتقارير الجديدة بتتغيّر، والفواتير القديمة لأ.
 */
class BulkPricesActivity : ChildActivity() {

    private companion object { const val PAGE = 200 }

    private lateinit var db: BackupStore
    private lateinit var col: LinearLayout
    private lateinit var status: TextView
    private lateinit var searchBox: Tokens.SearchBox
    private val fields = LinkedHashMap<String, Triple<EditText, Double, BackupStore.ItemRow>>()
    private var offset = 0
    private var loading = false
    private var exhausted = false
    private var basisName: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            db = AndroidDb.get(this)
            buildUi()
            loadPage()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(12), dp(16), dp(4))
        }
        head.addView(TextView(this).apply {
            text = "تعديل أسعار البيع"
            textSize = 20f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setTextColor(Tokens.textPrimary)
        })
        status = TextView(this).apply {
            text = "بيقرا…"
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(4), 0, dp(4))
        }
        head.addView(status)
        root.addView(head)

        searchBox = Tokens.searchWithScan(this, "ابحث باسم الصنف أو الكود") {}
        root.addView(searchBox.view)
        searchBox.field.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun afterTextChanged(s: android.text.Editable?) { reload() }
        })

        val tools = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(8), 0, dp(8), dp(2))
        }
        fun third(v: View) = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(2), 0, dp(2), 0) }
        val up = Tokens.action(this, "زوّد ٪")
        up.setOnClickListener { scale(true) }
        val down = Tokens.action(this, "قلّل ٪")
        down.setOnClickListener { scale(false) }
        val basis = Tokens.action(this, "آخر سعر تاجر")
        basis.setOnClickListener { pickParty() }
        tools.addView(up, third(up))
        tools.addView(down, third(down))
        tools.addView(basis, third(basis))
        root.addView(tools)

        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(4), dp(16), dp(24))
        }
        val scroll = ScrollView(this)
        scroll.addView(col)
        scroll.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        root.addView(scroll)

        val more = Tokens.action(this, "المزيد")
        more.setOnClickListener { loadPage() }
        root.addView(more)
        root.addView(Tokens.action(this, "احفظ التعديلات", primary = true).apply {
            setOnClickListener { save() }
        })
        setContentView(root)
    }

    private fun reload() {
        col.removeAllViews()
        fields.clear()
        offset = 0
        exhausted = false
        loadPage()
    }

    private fun loadPage() {
        if (loading || exhausted) return
        loading = true
        val q = searchBox.field.text.toString().trim().ifEmpty { null }
        Thread {
            val page = try {
                db.pageItemsFiltered(offset, PAGE, BackupStore.ItemFilter(query = q))
            } catch (e: Throwable) {
                emptyList()
            }
            runOnUiThread {
                for (r in page) col.addView(row(r))
                offset += page.size
                if (page.size < PAGE) exhausted = true
                loading = false
                status.text = "${fields.size} صنف في الشاشة" + (basisName?.let { " · الأساس: آخر سعر لـ" + it } ?: "")
            }
        }.start()
    }

    private fun row(r: BackupStore.ItemRow): View {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, dp(6), 0, dp(6))
        }
        box.addView(TextView(this).apply {
            text = (if (r.code.isNullOrBlank()) "" else "[" + r.code + "] ") + r.name
            textSize = 14f
            setTextColor(Tokens.textPrimary)
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        val field = Tokens.field(this).apply {
            textSize = 14f
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(Tokens.editNumber(r.salePrice))
            setPadding(dp(10), dp(6), dp(10), dp(6))
        }
        field.layoutParams = LinearLayout.LayoutParams(dp(100), ViewGroup.LayoutParams.WRAP_CONTENT)
        box.addView(field)
        fields[r.id] = Triple(field, r.salePrice, r)
        return box
    }

    private fun num(e: EditText): Double? = e.text.toString().trim()
        .replace('٫', '.').replace('٬', ',').toDoubleOrNull()

    /** زوّد أو قلّل نسبة على كل الأسعار المكتوبة. */
    private fun scale(up: Boolean) {
        val input = Tokens.field(this).apply {
            hint = "النسبة ٪"
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL
        }
        Tokens.dialog(this)
            .setTitle(if (up) "زوّد الأسعار بنسبة" else "قلّل الأسعار بنسبة")
            .setView(input)
            .setNegativeButton("رجوع", null)
            .setPositiveButton("طبّق") { _, _ ->
                val pct = input.text.toString().trim().replace('٫', '.').toDoubleOrNull() ?: return@setPositiveButton
                if (pct <= 0) return@setPositiveButton
                val factor = if (up) 1.0 + pct / 100.0 else 1.0 - pct / 100.0
                if (factor <= 0) return@setPositiveButton
                for ((_, triple) in fields) {
                    val current = num(triple.first) ?: continue
                    triple.first.setText(Tokens.editNumber(Money.round2(current * factor)))
                }
                basisName = null
            }
            .show()
    }

    /** سعّر على آخر سعر باع بيه تاجر معيّن. */
    private fun pickParty() {
        Thread {
            val parties = try {
                db.pagePartiesFiltered(0, 100, BackupStore.PartyFilter(kind = "customer"))
            } catch (e: Throwable) {
                emptyList()
            }
            runOnUiThread {
                if (parties.isEmpty()) {
                    Tokens.dialog(this).setMessage("مفيش عملاء.").setPositiveButton("تمام", null).show()
                    return@runOnUiThread
                }
                val names = parties.map { it.name }
                Tokens.dialog(this)
                    .setTitle("آخر سعر لأي عميل؟")
                    .setItems(names.toTypedArray()) { _, i ->
                        val p = parties[i]
                        applyBasis(p.id, p.name)
                    }
                    .setNegativeButton("إلغاء", null)
                    .show()
            }
        }.start()
    }

    private fun applyBasis(partyId: String, partyName: String) {
        Thread {
            val prices = try {
                db.lastSalePricesTo(partyId)
            } catch (e: Throwable) {
                emptyMap()
            }
            runOnUiThread {
                var filled = 0
                for ((id, triple) in fields) {
                    val p = prices[id] ?: continue
                    if (p <= 0) continue
                    triple.first.setText(Tokens.editNumber(p))
                    filled++
                }
                basisName = partyName
                status.text = "سعّر $filled صنف على آخر سعر لـ$partyName — راجعهم قبل الحفظ"
            }
        }.start()
    }

    private fun save() {
        val updates = ArrayList<Pair<String, Double>>()
        for ((id, triple) in fields) {
            val v = num(triple.first) ?: continue
            if (v < 0) continue
            if (Math.abs(v - triple.second) < 0.004) continue
            updates.add(id to v)
        }
        if (updates.isEmpty()) {
            Tokens.dialog(this).setMessage("مفيش سعر اتغيّر — عدّل الأسعار الأول.").setPositiveButton("تمام", null).show()
            return
        }
        Tokens.dialog(this)
            .setMessage("هيتغيّر سعر ${updates.size} صنف. الفواتير القديمة ما بتتغيّرش (أسعارها تاريخية).")
            .setNegativeButton("رجوع", null)
            .setPositiveButton("احفظ") { _, _ ->
                val progress = android.app.ProgressDialog.show(this, "", "بيحفظ…", true, false)
                Thread {
                    val changed = try {
                        db.setSalePrices(updates)
                    } catch (e: Throwable) {
                        -1
                    }
                    runOnUiThread {
                        try { progress.dismiss() } catch (ignored: Throwable) {}
                        if (changed < 0) {
                            Tokens.dialog(this).setMessage("ماحفظتش — جرّب تاني.").setPositiveButton("تمام", null).show()
                            return@runOnUiThread
                        }
                        Tokens.dialog(this).setMessage("اتغيّر سعر $changed صنف.").setPositiveButton("تمام") { _, _ -> reload() }.show()
                    }
                }.start()
            }
            .show()
    }
}
