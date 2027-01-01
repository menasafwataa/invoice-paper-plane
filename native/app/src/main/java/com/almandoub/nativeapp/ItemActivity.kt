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

        val detail = try {
            id?.let { AndroidDb.get(this).itemDetail(it) }
        } catch (e: Throwable) {
            col.addView(line("مش قادر يقرا الصنف: ${e.message}"))
            setContentView(scroll)
            return
        }
        if (detail == null) {
            col.addView(line("الصنف مش موجود"))
            setContentView(scroll)
            return
        }

        col.addView(title(detail.name))
        if (!detail.unit.isNullOrBlank()) col.addView(line("الوحدة: ${detail.unit}"))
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
        col.addView(row("المعروض", Paper.qtyText(detail.onHand)))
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
            col.addView(title("جرد (${detail.countRows.size})"))
            for (m in detail.countRows) col.addView(line("${m.date} · جرد · ${Tokens.money(m.effect)}"))
        }

        ActivityLogView.build(this, detail.id)?.let { col.addView(it) }
        setContentView(scroll)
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

    /**
     * **قايمة استعلام السعر**: ٢٠ سطر الأول و«المزيد» بيزوّد ٢٠.
     * الأرقام من `purchasePriceSummary` و`purchasePricePage` — استعلام واحد لكل صفحة،
     * مش لفّة في الرام، عشان صنف عنده ٥٠٠ فاتورة شراء ما يعلّقش الشاشة.
     */
    private fun showPriceQuery(productId: String, productName: String) {
        val db = AndroidDb.get(this)
        val summary = db.purchasePriceSummary(productId)
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; layoutDirection = View.LAYOUT_DIRECTION_RTL }
        val scroll = ScrollView(this).apply { addView(list) }
        if (summary == null) {
            list.addView(TextView(this).apply {
                text = "مفيش مشتريات مسجلة للصنف ده"
                textSize = 15f
                setTextColor(Tokens.textSecondary)
                setPadding(8, 24, 8, 24)
            })
        } else {
            val stats = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = Tokens.plate(this@ItemActivity, Tokens.surface, Tokens.border)
                setPadding(dp(12), dp(10), dp(12), dp(14))
            }
            stats.addView(Tokens.captionView(this, "آخر سعر · أقل سعر · متوسط آخر ٣  (${summary.count} مرة شراء)"))
            stats.addView(Tokens.numberView(this, Tokens.money(summary.last), Tokens.statNumber, Tokens.textPrimary))
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            row.addView(Tokens.labelView(this, "أقل ${Tokens.money(summary.lowest)}"), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(Tokens.labelView(this, "متوسط ${Tokens.money(summary.avgLast3)}"), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            stats.addView(row)
            list.addView(stats, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) })

            var offset = 0
            val more = Tokens.action(this, "").apply { text = "المزيد" }
            fun loadPage() {
                val page = db.purchasePricePage(productId, offset, PRICE_PAGE)
                offset += page.size
                for (h in page) {
                    val card = LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        background = Tokens.plate(this@ItemActivity, Tokens.surface, Tokens.border)
                        setPadding(dp(12), dp(8), dp(12), dp(12))
                    }
                    val top = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
                    top.addView(TextView(this).apply {
                        text = h.supplier.ifBlank { "بدون مورد" }
                        textSize = Tokens.rowTitle
                        setTypeface(typeface, Typeface.BOLD)
                        setTextColor(Tokens.textPrimary)
                    }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                    top.addView(TextView(this).apply {
                        text = Tokens.money(h.price)
                        textSize = Tokens.rowNumber
                        setTypeface(typeface, Typeface.BOLD)
                        setTextColor(Tokens.textPrimary)
                    })
                    card.addView(top)
                    card.addView(Tokens.captionView(this, Tokens.ltr(h.date) + "  ·  " + productName + "  ·  كمية " + Paper.qtyText(h.qty)))
                    list.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(6) })
                }
                // الزرار يفضل آخر حاجة، ويختفي لما مفيش صفحات تانية.
                if (list.indexOfChild(more) >= 0) list.removeView(more)
                if (offset < summary.count) list.addView(more)
            }
            more.setOnClickListener { loadPage() }
            loadPage()
        }
        Tokens.dialog(this)
            .setTitle("استعلام سعر · " + productName)
            .setView(scroll)
            .setNegativeButton("تمام", null)
            .show()
    }

    private companion object {
        /** صفحة القايمة: ٢٠ سطر الأول، و«المزيد» بيزوّد ٢٠. */
        const val PRICE_PAGE = 20
    }
}
