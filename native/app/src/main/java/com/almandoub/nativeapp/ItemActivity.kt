package com.almandoub.nativeapp

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** صنف واحد: الرصيد وتفصيله، وحركاته من المستندات والجرد. */
class ItemActivity : ChildActivity() {

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val started = SystemClock.uptimeMillis()
        val id = intent.getStringExtra("id")
        // **حركة الصنف من غير صنف محدد** (قرار الوالد ٢ يناير ٢٠٢٧): الشاشة بتفتح منتقي صنف
        // الأول، وبعد الاختيار بتفتح نفسها بالصنف. **منطق الحركة نفسه ما اتلمسش** — نفس الشاشة
        // ونفس القراءة، والفرق إنها بتبدأ بمُنتقي بدل ما تقول «الصنف مش موجود».
        if (id == null) {
            showPicker()
            return
        }
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(28, 28, 28, 40)
        }
        val scroll = ScrollView(this)
        scroll.addView(col)

        // **الصنف بره الـmain thread** (١ يناير ٢٠٢٧): أول قراءة لصنف بتوصل ٣٠٣ مللي على بيانات
        // مينا (٥٤ ألف بند) — الشاشة بترسم الأول والبيانات بتيجي في الخلفية.
        setContentView(scroll)
        Thread {
            var err: String? = null
            val detail = try {
                id?.let { AndroidDb.get(this).itemDetail(it) }
            } catch (e: Throwable) {
                err = e.message
                null
            }
            // **مستويات الوحدة** بتتقري في الخلفية مع الصنف: مصدر واحد لسلسلة المعاملات
            // (كرتونة ← شدة ← باكت ← حبة)، فالكارت ما بيحسبهاش لوحده.
            val levels = try {
                detail?.let { AndroidDb.get(this).units(it.id) } ?: emptyList()
            } catch (e: Throwable) {
                emptyList()
            }
            runOnUiThread {
                if (detail == null) {
                    col.addView(line(if (err != null) "مش قادر يقرا الصنف: $err" else "الصنف مش موجود"))
                    return@runOnUiThread
                }
                // **تحذير المخزون**: الرصيد محسوب من بنود المستندات — وفيه فواتير شراء بنودها
                // أقل من إجماليها (بيانات قديمة)، فالمخزون الحقيقي ممكن يكون أكتر.
                val fewer = try {
                    AndroidDb.get(this).purchasesWithFewerLinesThanTotal()
                } catch (e: Throwable) {
                    0
                }
                fillItem(col, detail, fewer, levels)
            }
        }.start()
    }


    /** **منتقي الصنف** لشاشة «حركة الصنف»: بحث بالاسم/الكود/الباركود، والدوس بيفتح الحركة. */
    private fun showPicker() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(16, 16, 16, 16)
        }
        root.addView(
            TextView(this).apply {
                text = "حركة الصنف — اختار الصنف"
                textSize = 18f
                setTextColor(Tokens.textPrimary)
                setTypeface(Typeface.DEFAULT_BOLD)
                setPadding(4, 0, 4, 8)
            },
        )
        val rows = ArrayList<BackupStore.ItemRow>()
        val list = android.widget.ListView(this).apply { divider = null; dividerHeight = 0 }
        val adapter = object : android.widget.BaseAdapter() {
            override fun getCount() = rows.size
            override fun getItem(position: Int) = rows[position]
            override fun getItemId(position: Int) = position.toLong()
            override fun getView(position: Int, convertView: View?, parent: ViewGroup?): View {
                val row = rows[position]
                return LinearLayout(this@ItemActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    background = Tokens.plate(this@ItemActivity, Tokens.surface, Tokens.border)
                    setPadding(14, 10, 14, 10)
                    layoutParams = LinearLayout.LayoutParams(
                        LinearLayout.LayoutParams.MATCH_PARENT,
                        LinearLayout.LayoutParams.WRAP_CONTENT,
                    ).apply { setMargins(8, 4, 8, 4) }
                    addView(
                        TextView(this@ItemActivity).apply {
                            text = row.name
                            textSize = 15f
                            setTextColor(Tokens.textPrimary)
                            setTypeface(Typeface.DEFAULT_BOLD)
                        },
                    )
                    val sub = ArrayList<String>()
                    row.code?.takeIf { it.isNotBlank() }?.let { sub.add("كود " + Tokens.ltr(it)) }
                    row.unit?.takeIf { it.isNotBlank() }?.let { sub.add(it) }
                    if (sub.isNotEmpty()) {
                        addView(
                            TextView(this@ItemActivity).apply {
                                text = sub.joinToString(" · ")
                                textSize = 12f
                                setTextColor(Tokens.textSecondary)
                            },
                        )
                    }
                }
            }
        }
        list.adapter = adapter
        lateinit var search: Tokens.SearchBox
        search = Tokens.searchWithScan(this, "ابحث باسم الصنف أو الكود أو الباركود") {
            scanBarcodeInto { code -> search.field.setText(code) }
        }
        root.addView(search.view, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        root.addView(list, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f))
        list.setOnItemClickListener { _, _, position, _ ->
            val picked = rows.getOrNull(position) ?: return@setOnItemClickListener
            startActivity(Intent(this, ItemActivity::class.java).putExtra("id", picked.id))
            finish()
        }

        fun load(q: String?) {
            Thread {
                val page = try {
                    AndroidDb.get(this).itemsPage(0, PICKER_PAGE, q?.trim()?.ifBlank { null })
                } catch (e: Throwable) {
                    emptyList()
                }
                runOnUiThread {
                    rows.clear(); rows.addAll(page); adapter.notifyDataSetChanged()
                }
            }.start()
        }
        search.field.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) {}
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {
                load(s?.toString())
            }
        })
        setContentView(root)
        load(null)
    }

    private fun fillItem(
        col: LinearLayout,
        detail: BackupStore.ItemDetail,
        fewerLinesPurchases: Int,
        levels: List<BackupStore.ProductUnit> = emptyList(),
    ) {
        col.addView(title(detail.name))
        if (!detail.code.isNullOrBlank()) col.addView(line("الكود: " + Tokens.ltr(detail.code!!)))
        if (!detail.altCode.isNullOrBlank()) col.addView(line("الرقم البديل: " + Tokens.ltr(detail.altCode!!)))
        // **الوحدات**: كل مستوى باسمه ومعامله وسعره — الأساسية والفرعية (كرتونة · شدة · باكت · حبة).
        // كان السطر بيقول اسم الوحدة الأساسية بس، فالمعاملات وأسعار الوحدات الكبيرة ما كانوش على
        // الكارت خالص (قرار مينا ٧ ديسمبر: الوحدة الأساسية + الفرعية، والقطع في الكرتونة تختلف
        // من صنف لصنف).
        if (levels.size > 1) {
            col.addView(title("الوحدات"))
            for (u in unitLines(levels)) col.addView(row(u.first, u.second))
        } else if (!detail.unit.isNullOrBlank()) {
            col.addView(line("الوحدة: ${detail.unit}"))
        }
        if (!detail.barcode.isNullOrBlank()) col.addView(line("الباركود: ${Tokens.ltr(detail.barcode!!)}"))
        col.addView(Tokens.action(this, "").apply {
            text = "تعديل الصنف"
            setOnClickListener {
                startActivity(
                    android.content.Intent(this@ItemActivity, ItemEditActivity::class.java)
                        .putExtra("id", detail.id)
                )
            }
        })
        // **استعلام السعر**: كل مرة اشترينا فيها الصنف من فواتير الشراء الفعلية، بأسعارها.
        // **`purchase_cost`**: دي أسعار شراء وتكلفة — بتتقفل على اللي مش مسموح له.
        if (StoreInfo.can(this, "purchase_cost")) {
            col.addView(Tokens.action(this, "").apply {
                text = "استعلام السعر"
                setOnClickListener { showPriceQuery(detail.id, detail.name) }
            })
        }

        // **الجرد**: اكتب اللي عدّيته واعتمده، والكمية المخزّنة تبقى هي، مع حركة مسجّلة.
        // **`stock_adjust`**: اعتماد الجرد بيكتب رصيد جديد — مفتاح لوحده، مش «المخزون».
        if (StoreInfo.can(this, "stock_adjust")) {
        val countBox = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        countBox.addView(TextView(this).apply { text = "الكمية المعدودة"; textSize = 14f })
        val field = Tokens.field(this).apply {
            textSize = 15f
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL
        }
        countBox.addView(field, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        countBox.addView(Tokens.action(this, "").apply {
            text = "اعتمد الجرد"
            setOnClickListener {
                val counted = Tokens.parseNumber(field.text)
                if (counted == null) {
                    Tokens.dialog(this@ItemActivity).setMessage("اكتب الكمية اللي عدّيتها")
                        .setPositiveButton("تمام", null).show()
                    return@setOnClickListener
                }
                Tokens.dialog(this@ItemActivity)
                    .setMessage("هيتسجّل جرد ${detail.name} بكمية $counted ويتغيّر الرصيد. تمام؟")
                    .setNegativeButton("رجوع", null)
                    .setPositiveButton("اعتمد") { _, _ ->
                        val changed = AndroidDb.get(this@ItemActivity).applyCount(
                            listOf(BackupStore.CountLine(detail.id, counted))
                        )
                        if (changed == 0) {
                            Tokens.dialog(this@ItemActivity).setMessage("الكمية زي ما هي، مفيش تغيير")
                                .setPositiveButton("تمام", null).show()
                        } else recreate()
                    }
                    .show()
            }
        })
        col.addView(countBox)
        }

        col.addView(title("الرصيد"))
        // **الرقم بشكل واحد**: نفس تفكيك الوحدات اللي في القايمة وسطر «المتاح» (`Paper.qtyWithUnits`)،
        // مش رقم مجرد بالوحدة الصغرى جنب قايمة بتقول «٤ كرتونة و٦».
        col.addView(row("المعروض", Paper.qtyWithUnits(detail.onHand, levels, detail.unit)))
        col.addView(row("المخزّن في البرنامج", Paper.qtyText(detail.stored)))
        val sinceCount = detail.countAt != null
        col.addView(row(if (sinceCount) "حركة المستندات بعد آخر جرد" else "حركة المستندات", Paper.qtyText(detail.deltaUsed)))
        col.addView(
            small(
                if (sinceCount)
                    "المعروض = المخزّن (اللي فيه آخر جرد) + حركة المستندات اللي بعد الجرد بس — نفس قاعدة البرنامج."
                else
                    "المعروض = المخزّن + حركة كل المستندات (الصنف ما اتجردش) — نفس قاعدة البرنامج."
            )
        )
        if (detail.minQty > 0) col.addView(row("حد الطلب", Paper.qtyText(detail.minQty)))
        // **عروض الكميات**: الشرائح كما هي من كارت الصنف، مرتبة بالكمية.
        if (detail.tiers.isNotEmpty() || detail.offers.isNotEmpty()) {
            col.addView(title("عروض الكميات"))
            for (t in detail.tiers) {
                col.addView(row("من " + Paper.qtyText(t.minQty), Paper.money(t.price)))
            }
            for (o in detail.offers) {
                val v = when (o.kind) {
                    "percent" -> Paper.qtyText(o.value) + "٪ خصم"
                    "amount" -> Paper.money(o.value) + " خصم"
                    else -> Paper.qtyText(o.value) + " هدية"
                }
                col.addView(row("من " + Paper.qtyText(o.minQty), v))
            }
        }
        if (fewerLinesPurchases > 0) {
            col.addView(
                small(
                    "الرصيد ده محسوب من بنود المستندات. فيه $fewerLinesPurchases فاتورة شراء " +
                        "بنودها أقل من إجماليها — يعني الرصيد الحقيقي ممكن يكون أكتر."
                )
            )
        }
        when {
            detail.onHand <= 0.0 -> col.addView(warn("خلص من المخزون"))
            detail.minQty > 0 && detail.onHand <= detail.minQty -> col.addView(warn("وصل حد الطلب"))
        }

        val counted = detail.movements.filter { !it.alreadyApplied }
        val applied = detail.movements.filter { it.alreadyApplied }
        col.addView(title("حركات بتحسب في الرصيد (${detail.unappliedCount})"))
        if (detail.unappliedCount > counted.size) {
            col.addView(
                small(
                    "معروض آخر ${counted.size} سطر من أصل ${detail.unappliedCount} — الباقي أقدم من كده."
                )
            )
        }
        if (counted.isEmpty()) col.addView(small("مفيش حركات بعد آخر جرد"))
        var sum = 0.0
        for (m in counted) {
            sum += m.effect
            col.addView(line("${m.date} · ${m.label} ${Tokens.ltr(m.number)} · ${Tokens.money(m.effect)}"))
        }
        if (counted.isNotEmpty()) {
            col.addView(row("مجموع الحركات المعروضة", Tokens.money(sum)))
        }
        if (applied.isNotEmpty()) {
            col.addView(
                small(
                    "وفي ${applied.size} مستند حركتهم داخلة خلاص في الرقم المخزّن (قبل آخر جرد) — " +
                        "مش معروضين هنا لأن حركتهم متحسوبة في المخزّن خلاص."
                )
            )
        }

        if (detail.countRows.isNotEmpty()) {
            col.addView(title("حركات المخزن (${detail.countRows.size})"))
            for (m in detail.countRows) col.addView(line("${m.date} · ${m.label} · ${Tokens.money(m.effect)}"))
        }

        ActivityLogView.build(this, detail.id)?.let { col.addView(it) }
    }


    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun title(t: String): TextView = TextView(this).apply {
        text = t; textSize = 20f; setTypeface(typeface, Typeface.BOLD); setPadding(0, 20, 0, 8)
    }

    private fun line(t: String): TextView = TextView(this).apply {
        text = t; textSize = 16f; setTextColor(Tokens.barBg); setPadding(0, 5, 0, 5)
    }

    private fun row(label: String, value: String): TextView = TextView(this).apply {
        text = "$label:  $value"; textSize = 17f; setTextColor(Tokens.textPrimary); setPadding(0, 6, 0, 6)
    }

    private fun warn(t: String): TextView = TextView(this).apply {
        text = t; textSize = 16f; setTextColor(Tokens.negative); setPadding(0, 8, 0, 8)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t; textSize = 13f; setTextColor(Tokens.textMuted); setPadding(0, 10, 0, 4)
    }

    private fun showPriceQuery(productId: String, productName: String) {
        PriceQuery.show(this, AndroidDb.get(this), productId, productName)
    }

    companion object {

        /** صفوف منتقي الصنف في «حركة الصنف» — البحث بيضيّق فمفيش داعي لتحميل الكل. */
        private const val PICKER_PAGE = 60

        /**
         * **سطور الوحدات على الكارت**: كل مستوى ← «معامله بالسنة الأساسية · سعره».
         *
         * السعر المنشور على المستوى بيغلب؛ ولو مفيش، بيتحسب من سعر الوحدة الصغرى × المعامل
         * (نفس قاعدة `lineStartPrice`) وبيبان إنه محسوب، عشان ما يبقاش رقم مخترع.
         */
        fun unitLines(levels: List<BackupStore.ProductUnit>): List<Pair<String, String>> {
            val base = levels.firstOrNull() ?: return emptyList()
            val out = ArrayList<Pair<String, String>>(levels.size)
            for (u in levels) {
                val scale = if (u.level == 1) "الوحدة الأساسية" else "= " + Paper.qtyText(u.factor) + " " + base.name
                val price = when {
                    u.price > 0 -> Paper.money(u.price)
                    u.level == 1 -> "مفيش سعر مسجّل"
                    else -> Paper.money(Money.round2(base.price * u.factor)) + " (من سعر " + base.name + ")"
                }
                out.add(u.name to scale + " · السعر " + price)
            }
            return out
        }
    }

}
