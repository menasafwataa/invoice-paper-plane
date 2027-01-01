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
class ReportsActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var col: LinearLayout
    private lateinit var scroll: ScrollView
    private val started = SystemClock.uptimeMillis()
    private var anchor: String? = null
    private var fromDay: String? = null
    private var toDay: String? = null
    private lateinit var fromBtn: Button
    private lateinit var toBtn: Button
    private lateinit var rangeLine: TextView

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
        val today = Tokens.action(this, "اليوم")
        val month = Tokens.action(this, "الشهر")
        val all = Tokens.action(this, "الكل")
        today.setOnClickListener { show("today") }
        month.setOnClickListener { show("month") }
        all.setOnClickListener { show("all") }
        // **فترة من/إلى بإيد مينا**: أي يوم لأي يوم، والأيام بصيغته (يوم-شهر-سنة).
        fromBtn = Tokens.action(this, "من")
        toBtn = Tokens.action(this, "إلى")
        fromBtn.setOnClickListener { pick(fromDay ?: defaultFrom(), "من") { d -> fromDay = d; show("range") } }
        toBtn.setOnClickListener { pick(toDay ?: defaultTo(), "إلى") { d -> toDay = d; show("range") } }
        bar.addView(today); bar.addView(month); bar.addView(all); bar.addView(fromBtn); bar.addView(toBtn)
        root.addView(bar)
        // الفترة المختارة بتتكتب تحت الزراير كاملة، لأن الزرار نفسه بيقصّ النص.
        rangeLine = TextView(this).apply {
            textSize = 15f; setTextColor(Tokens.textBody); setPadding(24, 6, 24, 6)
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        root.addView(rangeLine)
        // **تقرير الصلاحيات** شاشة لوحده: بيفتح فورًا، وبيشتغل أوفلاين، وبيطبع.
        root.addView(Tokens.action(this, "تقرير الصلاحيات").apply {
            setOnClickListener {
                startActivity(android.content.Intent(this@ReportsActivity, ExpiryReportActivity::class.java))
            }
        }, LinearLayout.LayoutParams(android.view.ViewGroup.LayoutParams.MATCH_PARENT, android.view.ViewGroup.LayoutParams.WRAP_CONTENT))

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
        if (period == "range" && fromDay == null && toDay == null) { fromDay = defaultFrom(); toDay = defaultTo() }
        val (from, to, label) = when (period) {
            // **العرض بصيغة ورق مينا** (يوم-شهر-سنة)، والفترة نفسها بتتحسب بـISO.
            "today" -> Triple(base, base, "يوم " + dateText(base))
            "month" -> Triple(base.substring(0, 7) + "-01", base, "شهر " + monthText(base))
            "range" -> {
                val a = fromDay ?: defaultFrom()
                val b = toDay ?: defaultTo()
                // لو الاتنين معكوسين بنقلبهم بدل ما نطلع صفر
                val (f, t2) = if (a <= b) a to b else b to a
                Triple(f, t2, "من " + dateText(f) + " إلى " + dateText(t2))
            }
            else -> Triple("2000-01-01", base, "كل الفترة حتى " + dateText(base))
        }
        rangeLine.text = "الفترة: من " + dateText(from) + " إلى " + dateText(to)
        val t = db.totals(from, to)
        col.addView(title(label))
        col.addView(row("المبيعات", money(t.sales)))
        col.addView(row("المرتجعات", money(t.returns)))
        col.addView(row("الصافي بعد المرجعات", money(t.net)))
        // **سطر الضريبة**: جوه المبيعات والمرتجعات، والسطر ده بيقول نصيبها الصافي —
        // ما يظهرش خالص لو مفيش ضريبة في الفترة (نسبة صفر = مفيش سطر).
        if (t.tax != 0.0) col.addView(row("ضريبة القيمة المضافة", money(t.tax)))
        col.addView(row("المشتريات", money(t.purchases)))
        col.addView(row("مرتجع مشتريات", money(t.purchaseReturns)))
        // **ضريبة المشتريات سطر لوحدها**: محفوظة على كل فاتورة شراء وقت حفظها، وصافي المرتجعات
        // منها — عشان تبقى جاهزة لأي حساب ضريبة مستحقة بعدين (الحساب نفسه مش هنا).
        if (t.taxPurchases != 0.0) col.addView(row("ضريبة مشتريات", money(t.taxPurchases)))
        col.addView(row("عدد المستندات", t.invoices.toString()))
        col.addView(small("المبيعات موجبة دايمًا والمرتجع سطر لوحده، والصافي = المبيعات − المرتجعات. المستند المكرر مش بيتحسب."))
<<<<<<< HEAD
        if (t.tax != 0.0) {
            col.addView(small("ضريبة القيمة المضافة محسوبة جوه المبيعات والمرتجعات (على إجمالي كل مستند) — السطر اللي فوق نصيبها الصافي، مش مضافة على الصافي تاني."))
        }
=======
        // **عمولات المناديب**: شاشة لوحدها — النسبة والمبلغ الثابت بيتحددوا فيها، والعمولة
        // بتتجمّد على كل مستند وقت حفظه.
        col.addView(Tokens.action(this, "عمولات المناديب").apply {
            setOnClickListener {
                startActivity(android.content.Intent(this@ReportsActivity, RepCommissionsActivity::class.java))
            }
        })
>>>>>>> 060143d8 (Native: rep commission (frozen per document), editable paper template, item alt code)

        // **تقرير الأصناف**: على مستوى البنود — والفرق عن صافي الفواتير بيتقال تحت الجدول.
        val items = db.itemReport(from, to, 20)
        if (items.isNotEmpty()) {
            col.addView(title("أعلى ${items.size} صنف بيعًا"))
            for (r in items) {
                // **من غير عمود ربح هنا**: الربح بيتعرض في قسم «ربح الأصناف» بطريقة الويب (بنصيب
                // الخصم وباستثناء البنود غير المسعّرة) — رقمين ربح مختلفين على شاشة واحدة لخبطة.
                col.addView(line("${r.name} · كمية ${num(r.qty)} · بيع ${money(r.sales)} · تكلفة ${money(r.cost)}"))
            }
            // **مفيش تفسير مخترع للفرق**: القايمة دي أعلى ٢٠ صنف بس، فمفيش فرق يتفسّر أصلًا.
            // ولو حبّ يقارن: بنود الملف نفسها مش دايمًا بتجمع لإجمالي الفاتورة، والخصومات
            // المسجّلة في الفترة ($45020.22 على الملف كله) مش هي الفرق.
            col.addView(small("دي أعلى 20 صنف بيعًا في الفترة — مش كل الأصناف."))
        }

        // **ربح الأصناف**: نفس منطق الويب — نصيب السطر من خصم الفاتورة جوّه الربح، والبنود اللي
        // من غير تكلفة مسجّلة بتتعدّ لوحدها وما بتظهرش ربح.
        val profit = db.itemProfitReport(from, to, 10)
        col.addView(title("ربح الأصناف"))
        // **الأرباح مفتاح صلاحية**: المندوب مقفول له افتراضيًا في البرنامج الحالي.
        if (!StoreInfo.can(this, "profits")) {
            col.addView(small("الأرباح مقفولة لدورك — صاحب الحساب اللي يفتحها."))
        } else if (!StoreInfo.isPaid(this)) {
            // **الميزة المدفوعة بتفضل ظاهرة**: بتقول إنها محتاجة تفعيل، مش بتختفي.
            col.addView(small("تقرير الأرباح من ميزات النسخة المدفوعة — محتاج تفعيل من الإعدادات."))
        } else {
            col.addView(row("إجمالي الربح", money(profit.profitTotal)))
            if (profit.uncostedLines > 0) {
                col.addView(
                    row(
                        "بنود من غير تكلفة",
                        "${profit.uncostedLines} بند · بيع ${money(profit.uncostedSales)}",
                    )
                )
            }
            for (r in profit.rows) {
                col.addView(line("${r.name} · بيع ${money(r.sales)} · تكلفة ${money(r.cost)} · ربح ${money(r.profit)}"))
            }
            col.addView(
                small(
                    "الربح = (إجمالي السطر − الكمية × التكلفة المسجّلة) + نصيب السطر من خصم الفاتورة. " +
                        "الضريبة والإضافات على مستوى الفاتورة بتتوزّع على البنود بنسبة إجمالي كل بند، " +
                        "والبنود اللي من غير تكلفة مسجّلة ما بتتحسبش ربح — بتتعدّ في السطر اللي فوق."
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

    private fun defaultFrom(): String = (anchor ?: LocalDate.now(ZoneId.of("Africa/Cairo")).toString()).substring(0, 7) + "-01"

    private fun defaultTo(): String = anchor ?: LocalDate.now(ZoneId.of("Africa/Cairo")).toString()

    /** منتقي يوم بلغة مينا: التاريخ بيتخزن ISO وبس بيتعرض بصيغته. */
    private fun pick(initial: String, title: String, onPick: (String) -> Unit) {
        val iso = try { LocalDate.parse(initial) } catch (e: Throwable) { LocalDate.now(ZoneId.of("Africa/Cairo")) }
        val dlg = android.app.DatePickerDialog(Tokens.dialogContext(this), { _, y, m, d -> onPick(LocalDate.of(y, m + 1, d).toString()) },
            iso.year, iso.monthValue - 1, iso.dayOfMonth)
        dlg.setTitle(title)
        dlg.show()
    }

    /** شهر بصيغة مينا: ١٢-٢٠٢٦. */
    private fun monthText(iso: String): String =
        if (iso.length >= 7) "\u2066" + iso.substring(5, 7) + "-" + iso.substring(0, 4) + "\u2069" else iso

    private fun num(v: Double): String =
        if (v == Math.floor(v)) v.toLong().toString() else String.format(java.util.Locale.US, "%.2f", v)

    private fun money(v: Double): String = Tokens.money(v)

    private fun title(t: String): TextView = TextView(this).apply {
        text = t; textSize = 19f; setTypeface(typeface, Typeface.BOLD); setPadding(0, 18, 0, 8)
    }

    private fun row(label: String, value: String): TextView = TextView(this).apply {
        text = "$label:  $value"; textSize = 17f; setTextColor(Tokens.textPrimary); setPadding(0, 6, 0, 6)
    }

    private fun line(t: String): TextView = TextView(this).apply {
        text = t; textSize = 15f; setTextColor(Tokens.textBody); setPadding(0, 5, 0, 5)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t; textSize = 13f; setTextColor(Tokens.textMuted); setPadding(0, 10, 0, 4)
    }
}
