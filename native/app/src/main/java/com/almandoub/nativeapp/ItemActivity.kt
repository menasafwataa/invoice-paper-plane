package com.almandoub.nativeapp

import android.app.Activity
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


    private fun fillItem(
        col: LinearLayout,
        detail: BackupStore.ItemDetail,
        fewerLinesPurchases: Int,
        levels: List<BackupStore.ProductUnit> = emptyList(),
    ) {
        // **طباعة/مشاركة حركة الصنف** (#91): الصنف وأرقامه وحركاته على ورقة واحدة — تُطبع أو
        // تتبعت PDF بنفس مسار الفاتورة، والأرقام هي اللي على الشاشة بالحرف (مفيش حساب هنا).
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, 0, 0, 12)
        }
        val printBtn = Tokens.action(this, "طباعة الحركة")
        printBtn.setOnClickListener { printMovement(detail) }
        val shareBtn = Tokens.action(this, "مشاركة PDF")
        shareBtn.setOnClickListener { shareMovement(detail) }
        val half = { v: View -> LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(4, 0, 4, 0) } }
        bar.addView(printBtn, half(printBtn))
        bar.addView(shareBtn, half(shareBtn))
        col.addView(bar)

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
        col.addView(Tokens.action(this, "").apply {
            text = "استعلام السعر"
            setOnClickListener { showPriceQuery(detail.id, detail.name) }
        })

        // **الجرد**: اكتب اللي عدّيته واعتمده، والكمية المخزّنة تبقى هي، مع حركة مسجّلة.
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

    /** ورقة حركة الصنف: الرصيد وتفصيله والحركات — نفس أرقام الشاشة. */
    private fun movementHtml(d: BackupStore.ItemDetail): String {
        val sb = StringBuilder()
        for (m in d.movements.filter { !it.alreadyApplied }) {
            sb.append(
                "<tr><td>" + esc(m.date) + "</td><td>" + esc(m.label) + " " + esc(m.number) +
                    "</td><td>" + Tokens.money(m.effect) + "</td></tr>",
            )
        }
        return """
            <!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8">
            <style>
              body { font-family: sans-serif; padding: 12px; color: #222; }
              h1 { font-size: 18px; margin: 0 0 2px 0; }
              .sub { color: #666; font-size: 12px; margin-bottom: 10px; }
              table { width: 100%; border-collapse: collapse; font-size: 12px; }
              th, td { border-bottom: 1px solid #ddd; padding: 5px 4px; text-align: right; }
              th { background: #f4f4f4; }
              .k { color: #555; }
            </style></head><body>
            <h1>حركة الصنف: ${esc(d.name)}</h1>
            <div class="sub">${esc(StoreInfo.name(this))}${if (d.code.isNullOrBlank()) "" else " · كود " + esc(d.code!!)}</div>
            <table>
              <tr><td class="k">المعروض</td><td>${Paper.qtyText(d.onHand)} ${esc(d.unit ?: "")}</td></tr>
              <tr><td class="k">المخزّن في البرنامج</td><td>${Paper.qtyText(d.stored)}</td></tr>
              <tr><td class="k">حركة المستندات</td><td>${Paper.qtyText(d.deltaUsed)}</td></tr>
              <tr><td class="k">حد الطلب</td><td>${Paper.qtyText(d.minQty)}</td></tr>
            </table>
            <h1 style="margin-top:14px">الحركات (${d.unappliedCount})</h1>
            <table>
              <tr><th>التاريخ</th><th>المستند</th><th>الأثر</th></tr>
              ${sb}
            </table>
            <div class="sub">المعروض = المخزّن + حركة المستندات. الحركات اللي قبل آخر جرد داخلة في المخزّن خلاص.</div>
            </body></html>
        """.trimIndent()
    }

    private fun printMovement(d: BackupStore.ItemDetail) {
        val html = movementHtml(d)
        val web = android.webkit.WebView(this)
        web.settings.javaScriptEnabled = false
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
        web.webViewClient = object : android.webkit.WebViewClient() {
            override fun onPageFinished(view: android.webkit.WebView, url: String) {
                val pm = getSystemService(android.content.Context.PRINT_SERVICE) as android.print.PrintManager
                pm.print("حركة " + d.name, view.createPrintDocumentAdapter("item-movement"), null)
            }
        }
    }

    private fun shareMovement(d: BackupStore.ItemDetail) {
        PdfShare.share(this, movementHtml(d), "حركة-" + d.name)
    }

    private fun esc(v: String?): String = (v ?: "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")

}
