package com.almandoub.nativeapp

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.time.LocalDate
import java.time.ZoneId

/** التقارير: بيع ومرتجع وصافي ومشتريات لفترة — كلها من إجماليات المستندات. */
class ReportsActivity : Activity() {

    private lateinit var db: BackupStore
    private lateinit var col: LinearLayout
    private lateinit var scroll: ScrollView
    private val started = SystemClock.uptimeMillis()
    private var anchor: String? = null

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
        val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(8, 8, 8, 0) }
        val today = Button(this).apply { text = "اليوم" }
        val month = Button(this).apply { text = "الشهر" }
        val all = Button(this).apply { text = "الكل" }
        today.setOnClickListener { show("today") }
        month.setOnClickListener { show("month") }
        all.setOnClickListener { show("all") }
        bar.addView(today); bar.addView(month); bar.addView(all)
        root.addView(bar)

        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 12, 24, 40)
        }
        scroll = ScrollView(this)
        scroll.addView(col)
        scroll.layoutParams = LinearLayout.LayoutParams(android.view.ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        root.addView(scroll)
        setContentView(root)

        Thread {
            db = AndroidDb.get(this)
            anchor = db.lastActivityDay()
            runOnUiThread { show("month") }
        }.start()
    }

    private fun show(period: String) {
        if (!::db.isInitialized) return
        col.removeAllViews()
        val zone = ZoneId.of("Africa/Cairo")
        val today = LocalDate.now(zone).toString()
        val base = anchor ?: today
        val (from, to, label) = when (period) {
            // **العرض بصيغة ورق مينا** (يوم-شهر-سنة)، والفترة نفسها بتتحسب بـISO.
            "today" -> Triple(base, base, "يوم " + dateText(base))
            "month" -> Triple(base.substring(0, 7) + "-01", base, "شهر " + monthText(base))
            else -> Triple("2000-01-01", base, "كل الفترة حتى " + dateText(base))
        }
        val t = db.totals(from, to)
        col.addView(title(label))
        col.addView(row("المبيعات", money(t.sales)))
        col.addView(row("المرتجعات", money(t.returns)))
        col.addView(row("الصافي بعد المرجعات", money(t.net)))
        col.addView(row("المشتريات", money(t.purchases)))
        col.addView(row("مرتجع مشتريات", money(t.purchaseReturns)))
        col.addView(row("عدد المستندات", t.invoices.toString()))
        col.addView(small("المبيعات موجبة دايمًا والمرتجع سطر لوحده، والصافي = المبيعات − المرتجعات. المستند المكرر مش بيتحسب."))

        // **تقرير الأصناف**: على مستوى البنود — والفرق عن صافي الفواتير بيتقال تحت الجدول.
        val items = db.itemReport(from, to, 20)
        if (items.isNotEmpty()) {
            col.addView(title("أعلى الأصناف بيعًا (${items.size})"))
            for (r in items) {
                col.addView(line("${r.name} · كمية ${num(r.qty)} · بيع ${money(r.sales)} · تكلفة ${money(r.cost)} · ربح ${money(r.profit)}"))
            }
            val itemSales = items.sumOf { it.sales }
            col.addView(
                small(
                    "تقرير الأصناف على مستوى البنود. الفرق بينه وبين صافي الفواتير في الملخص " +
                        "(بيع البنود ${money(itemSales)} · صافي الفواتير ${money(t.net)}) هو خصومات وإضافات " +
                        "على مستوى الفاتورة نفسها."
                )
            )
        }

        // **تقرير العملاء والموردين**: البيع والتحصيل في الفترة، **والرصيد الحيّ** من القاعدة.
        val parties = db.partyReport(from, to, "customer", 20)
        if (parties.isNotEmpty()) {
            col.addView(title("أكبر الحسابات (${parties.size})"))
            for (r in parties) {
                col.addView(
                    line("${r.name} · ${r.documents} مستند · بيع ${money(r.sales)} · تحصيل ${money(r.collected)} · رصيد ${money(r.liveBalance)}")
                )
            }
            col.addView(small("الرصيد هنا هو رصيد الحساب النهاردة، مش رصيد آخر مستند في الفترة."))
        }

        val days = db.dailyTotals(from, to, 31)
        col.addView(title("يوم بيوم (${days.size})"))
        if (days.isEmpty()) col.addView(small("مفيش حركة في الفترة دي"))
        for (d in days) {
            col.addView(line("${dateText(d.day)} · بيع ${money(d.sales)} · مرتجع ${money(d.returns)} · صافي ${money(d.net)} · ${d.invoices} مستند"))
        }
        col.addView(small("فتح الشاشة: ${SystemClock.uptimeMillis() - started} مللي"))
    }

    /** شهر بصيغة مينا: ١٢-٢٠٢٦. */
    private fun monthText(iso: String): String =
        if (iso.length >= 7) "\u2066" + iso.substring(5, 7) + "-" + iso.substring(0, 4) + "\u2069" else iso

    private fun num(v: Double): String =
        if (v == Math.floor(v)) v.toLong().toString() else String.format(java.util.Locale.US, "%.2f", v)

    private fun money(v: Double): String = String.format(java.util.Locale.US, "%,.2f", v)

    private fun title(t: String): TextView = TextView(this).apply {
        text = t; textSize = 19f; setTypeface(typeface, Typeface.BOLD); setPadding(0, 18, 0, 8)
    }

    private fun row(label: String, value: String): TextView = TextView(this).apply {
        text = "$label:  $value"; textSize = 17f; setTextColor(Color.parseColor("#111111")); setPadding(0, 6, 0, 6)
    }

    private fun line(t: String): TextView = TextView(this).apply {
        text = t; textSize = 15f; setTextColor(Color.parseColor("#333333")); setPadding(0, 5, 0, 5)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t; textSize = 13f; setTextColor(Color.parseColor("#666666")); setPadding(0, 10, 0, 4)
    }
}
