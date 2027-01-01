package com.almandoub.nativeapp

import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **الجرد الجماعي** (#89): بتعدّ عدة أصناف مرة واحدة، وبعدين تعتمد — الكمية المخزّنة تبقى هي
 * اللي عدّيتها، وكل صنف بياخد حركة جرد بتاريخ الاعتماد (زي جرد الصنف الواحد بالحرف).
 *
 * الحساب كله في `BackupStore.applyCount` — الشاشة بتجمع الأرقام اللي اتكتبت بس، ومفيش رقم
 * بيتحسب هنا. الأصناف اللي خانتها فاضية **ما بتتلمسش**، والصنف اللي عدّيته بنفس الرصيد
 * `applyCount` بيتخطاه لوحده (مفيش حركة ميتة).
 */
class StocktakeActivity : ChildActivity() {

    private companion object { const val PAGE = 100 }

    private lateinit var db: BackupStore
    private lateinit var col: LinearLayout
    private lateinit var status: TextView
    private lateinit var searchBox: Tokens.SearchBox
    private val fields = LinkedHashMap<String, Pair<EditText, BackupStore.ItemRow>>()
    private var offset = 0
    private var loading = false
    private var exhausted = false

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
            text = "جرد جماعي"
            textSize = 20f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setTextColor(Tokens.textPrimary)
        })
        head.addView(TextView(this).apply {
            text = "اكتب اللي عدّيته جنب الأصناف، وسيب الباقي فاضي. اللي فاضي ما بيتغيّرش."
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(4), 0, dp(4))
        })
        root.addView(head)

        searchBox = Tokens.searchWithScan(this, "ابحث باسم الصنف أو الكود") {
            // الجرد بيتم بالكتابة مش بالباركود — البحث بيفلتر القايمة.
        }
        root.addView(searchBox.view)
        searchBox.field.addTextChangedListener(object : android.text.TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun afterTextChanged(s: android.text.Editable?) {
                reload()
            }
        })

        status = TextView(this).apply {
            text = "بيقرا…"
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(dp(16), dp(4), dp(16), dp(4))
        }
        root.addView(status)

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

        root.addView(Tokens.action(this, "اعتمد الجرد", primary = true).apply {
            setOnClickListener { commit() }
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
                status.text = if (fields.isEmpty() && page.isEmpty()) {
                    "مفيش أصناف بالبحث ده"
                } else {
                    "معروض ${fields.size} صنف" + if (exhausted) "" else " · فيه أكتر"
                }
            }
        }.start()
    }

    private fun row(r: BackupStore.ItemRow): View {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, dp(6), 0, dp(6))
        }
        val name = TextView(this).apply {
            text = (if (r.code.isNullOrBlank()) "" else "[" + r.code + "] ") + r.name
            textSize = 14f
            setTextColor(Tokens.textPrimary)
        }
        box.addView(name, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        box.addView(TextView(this).apply {
            text = "المعروض " + Paper.qtyText(r.onHand) + (if (r.stopped) " · موقوف" else "")
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(dp(6), 0, dp(6), 0)
        })
        val field = Tokens.field(this).apply {
            hint = "العدد"
            textSize = 14f
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL
            setPadding(dp(10), dp(6), dp(10), dp(6))
        }
        field.layoutParams = LinearLayout.LayoutParams(dp(90), ViewGroup.LayoutParams.WRAP_CONTENT)
        box.addView(field)
        fields[r.id] = field to r
        return box
    }

    private fun commit() {
        val lines = ArrayList<BackupStore.CountLine>()
        var missing = 0
        for ((id, pair) in fields) {
            val raw = pair.first.text.toString().trim()
            if (raw.isEmpty()) continue
            val v = raw.replace('٫', '.').replace('٬', ',').toDoubleOrNull()
            if (v == null || v < 0) {
                missing++
                continue
            }
            lines.add(BackupStore.CountLine(id, v))
        }
        if (lines.isEmpty()) {
            Tokens.dialog(this).setMessage("مفيش أرقام مكتوبة — اكتب العدد جنب الأصناف اللي عدّيتها.")
                .setPositiveButton("تمام", null).show()
            return
        }
        val msg = "هيتعدّل رصيد ${lines.size} صنف على اللي عدّيته، وكل واحد هياخد حركة جرد بتاريخ النهاردة." +
            (if (missing > 0) "\n\nفيه $missing خانة فيها رقم مش مفهوم وهتتساب زي ما هي." else "")
        Tokens.dialog(this)
            .setMessage(msg)
            .setNegativeButton("رجوع", null)
            .setPositiveButton("اعتمد") { _, _ ->
                val progress = android.app.ProgressDialog.show(this, "", "بيعتمد الجرد…", true, false)
                Thread {
                    val changed = try {
                        db.applyCount(lines)
                    } catch (e: Throwable) {
                        -1
                    }
                    runOnUiThread {
                        try { progress.dismiss() } catch (ignored: Throwable) {}
                        if (changed < 0) {
                            Tokens.dialog(this).setMessage("الجرد ماحصلش — جرّب تاني.").setPositiveButton("تمام", null).show()
                            return@runOnUiThread
                        }
                        Tokens.dialog(this)
                            .setMessage("اتعتمد الجرد — $changed صنف اتغيّر رصيده. الباقي كان زي ما هو.")
                            .setPositiveButton("تمام") { _, _ -> reload() }
                            .show()
                    }
                }.start()
            }
            .show()
    }
}
