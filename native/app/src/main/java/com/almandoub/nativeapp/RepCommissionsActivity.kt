package com.almandoub.nativeapp

import android.graphics.Typeface
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.time.LocalDate
import java.time.ZoneId

/**
 * **عمولات المناديب**: لكل مندوب عدد فواتيره ومبيعاته الصافية وعمولته، لفترة.
 *
 * ميزة مدفوعة زي باقي حاجات المدفوع: الشاشة ظاهرة دايمًا، واللي مش مفعّل بتطلعله رسالة
 * تفعيل بدل ما الشاشة تختفي.
 *
 * النسبة والمبلغ الثابت بيتحددوا هنا، وبيتجمّدوا على كل مستند وقت حفظه — فتغيير النسبة
 * بعد كده ما بيغيّرش فاتورة قديمة.
 */
class RepCommissionsActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var col: LinearLayout
    private lateinit var rangeLine: TextView
    private var fromDay: String? = null
    private var toDay: String? = null
    private var period = "month"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **`commissions`**: الشاشة دي بتوري عمولة كل مندوب — مفتاح لوحده، مش «التقارير».
        if (StoreInfo.blocked(this, "commissions", "عمولات المناديب")) return
        try {
            buildUi()
        } catch (e: Throwable) {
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
        today.setOnClickListener { period = "today"; show() }
        month.setOnClickListener { period = "month"; show() }
        all.setOnClickListener { period = "all"; show() }
        val fromBtn = Tokens.action(this, "من")
        val toBtn = Tokens.action(this, "إلى")
        fromBtn.setOnClickListener { pickDay(fromDay ?: defaultFrom()) { fromDay = it; period = "range"; show() } }
        toBtn.setOnClickListener { pickDay(toDay ?: defaultTo()) { toDay = it; period = "range"; show() } }
        bar.addView(today); bar.addView(month); bar.addView(all); bar.addView(fromBtn); bar.addView(toBtn)
        root.addView(bar)
        rangeLine = TextView(this).apply {
            textSize = 15f; setTextColor(Tokens.textBody); setPadding(24, 6, 24, 6)
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        root.addView(rangeLine)
        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(24, 12, 24, 96)
        }
        val scroll = ScrollView(this); scroll.addView(col)
        scroll.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        root.addView(scroll)
        setContentView(root)
        db = AndroidDb.get(this)
        show()
    }

    private fun defaultFrom(): String = (LocalDate.now(ZoneId.of("Africa/Cairo")).withDayOfMonth(1)).toString()

    private fun defaultTo(): String = LocalDate.now(ZoneId.of("Africa/Cairo")).toString()

    private fun pickDay(initial: String, onPick: (String) -> Unit) {
        val parts = initial.split("-")
        val y = parts.getOrNull(0)?.toIntOrNull() ?: 2026
        val m = (parts.getOrNull(1)?.toIntOrNull() ?: 1) - 1
        val d = parts.getOrNull(2)?.toIntOrNull() ?: 1
        val picker = android.app.DatePickerDialog(Tokens.dialogContext(this), { _, yy, mm, dd ->
            onPick(String.format(java.util.Locale.US, "%04d-%02d-%02d", yy, mm + 1, dd))
        }, y, m, d)
        picker.show()
    }

    private fun show() {
        col.removeAllViews()
        val today = LocalDate.now(ZoneId.of("Africa/Cairo")).toString()
        val anchor = db.lastActivityDay() ?: today
        val (from, to) = when (period) {
            "today" -> anchor to anchor
            "range" -> {
                val a = fromDay ?: defaultFrom()
                val b = toDay ?: defaultTo()
                if (a <= b) a to b else b to a
            }
            "all" -> "2000-01-01" to anchor
            else -> anchor.substring(0, 7) + "-01" to anchor
        }
        rangeLine.text = "الفترة: من " + dateText(from) + " إلى " + dateText(to)

        col.addView(title("عمولات المناديب"))

        // **عمولة المناديب مدفوعة** (قرار ١ يناير ٢٠٢٧): «اختيار المندوب» في الفاتورة و«عمولة
        // المناديب» هنا ميزة إدارة مناديب واحدة — فمينفعش واحدة مدفوعة والتانية مجانية.
        // ومفيش أرقام عمولات بتتعرض لحد مش مفعّل.
        if (!RepGate.allows(this)) {
            col.addView(small("عمولة المناديب من ميزات النسخة المدفوعة — محتاج تفعيل من الإعدادات."))
            col.addView(Tokens.action(this, "افتح الإعدادات", primary = true).apply {
                setOnClickListener {
                    startActivity(android.content.Intent(this@RepCommissionsActivity, SettingsActivity::class.java))
                }
            })
            return
        }

        val rows = db.repCommissions(from, to)
        val reps = db.reps()
        if (reps.isEmpty() && rows.isEmpty()) {
            col.addView(small("مفيش مناديب لسه. ضيف مندوب وحدد نسبته أو مبلغه الثابت، وبعد كده اختاره على الفاتورة."))
        }
        var totalCommission = 0.0
        for (r in rows) {
            totalCommission += r.commission
            val card = Tokens.card(this)
            card.addView(TextView(this).apply {
                text = if (r.repName.isBlank()) "مندوب مش معروف" else r.repName
                textSize = Tokens.body
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Tokens.textPrimary)
            })
            card.addView(row("عدد فواتيره", r.invoices.toString()))
            if (r.returns > 0) card.addView(row("مرتجعات", r.returns.toString()))
            card.addView(row("إجمالي مبيعاته (بعد المرتجعات)", money(r.sales)))
            card.addView(row("إجمالي عمولته", money(r.commission)))
            col.addView(card)
        }
        if (rows.isNotEmpty()) {
            col.addView(row("إجمالي العمولات في الفترة", money(totalCommission)))
            col.addView(small("المبيعات صافي بعد المرتجعات، والعمولة مجموع المتجمّد على كل مستند في الفترة — مش محسوبة من نسبة النهاردة."))
        }

        // ——— المناديب ونسبهم ———
        col.addView(title("المناديب ونسبهم"))
        for (rep in reps) {
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, 6, 0, 6) }
            row.addView(TextView(this).apply {
                text = rep.name + " · " + rateText(rep) + (if (rep.phone.isBlank()) "" else " · " + Tokens.ltr(rep.phone))
                textSize = Tokens.body
                setTextColor(Tokens.textPrimary)
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(Tokens.action(this, "").apply {
                text = "تعديل"
                setOnClickListener { editRep(rep) }
            }, LinearLayout.LayoutParams(dp(72), ViewGroup.LayoutParams.WRAP_CONTENT))
            row.addView(Tokens.action(this, "").apply {
                text = "حذف"
                setOnClickListener {
                    val refusal = db.deleteRep(rep.id)
                    if (refusal != null) say(refusal) else show()
                }
            }, LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT))
            col.addView(row)
        }
        col.addView(Tokens.action(this, "أضف مندوب", primary = true).apply {
            setOnClickListener { editRep(null) }
        })
    }

    private fun rateText(rep: BackupStore.Rep): String {
        val parts = ArrayList<String>()
        if (rep.rate > 0) parts.add("نسبة " + fmt(rep.rate) + "٪")
        if (rep.fixed > 0) parts.add("ثابت " + money(rep.fixed) + " لكل فاتورة")
        return if (parts.isEmpty()) "من غير عمولة" else parts.joinToString(" + ")
    }

    /** إضافة أو تعديل مندوب: الاسم والموبايل والنسبة والمبلغ الثابت. */
    private fun editRep(existing: BackupStore.Rep?) {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(12), dp(8), dp(12), dp(8))
        }
        val name = Tokens.field(this).apply { hint = "اسم المندوب"; textSize = 15f; setText(existing?.name ?: "") }
        val phone = Tokens.field(this).apply { hint = "الموبايل (اختياري)"; textSize = 15f; setText(existing?.phone ?: "") }
        val rate = Tokens.field(this).apply {
            hint = "نسبة من قيمة الفاتورة (٪)"
            textSize = 15f
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(if (existing == null || existing.rate == 0.0) "" else Tokens.editNumber(existing.rate))
        }
        val fixed = Tokens.field(this).apply {
            hint = "مبلغ ثابت لكل فاتورة"
            textSize = 15f
            inputType = android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(if (existing == null || existing.fixed == 0.0) "" else Tokens.editNumber(existing.fixed))
        }
        box.addView(TextView(this).apply { text = "النسبة والمبلغ الثابت — أي واحد فيهم أو الاتنين"; textSize = 13f; setTextColor(Tokens.textMuted) })
        box.addView(name); box.addView(phone); box.addView(rate); box.addView(fixed)
        box.addView(TextView(this).apply {
            text = "العمولة بتتحسب على الصافي بعد المرتجعات، وبتتجمّد على الفاتورة وقت الحفظ."
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(8), 0, 0)
        })
        Tokens.dialog(this)
            .setTitle(if (existing == null) "مندوب جديد" else "تعديل مندوب")
            .setView(box)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("احفظ") { _, _ ->
                val n = name.text.toString().trim()
                if (n.isEmpty()) {
                    say("اكتب اسم المندوب")
                    return@setPositiveButton
                }
                db.saveRep(
                    name = n,
                    phone = phone.text.toString(),
                    rate = Tokens.parseNumber(rate.text) ?: 0.0,
                    fixed = Tokens.parseNumber(fixed.text) ?: 0.0,
                    id = existing?.id ?: java.util.UUID.randomUUID().toString(),
                )
                show()
            }
            .show()
    }

    private fun say(text: String) {
        Tokens.dialog(this).setMessage(text).setPositiveButton("تمام", null).show()
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun money(v: Double): String = Tokens.money(v)

    private fun fmt(v: Double): String =
        if (v == Math.floor(v)) v.toLong().toString() else String.format(java.util.Locale.US, "%.2f", v)

    private fun title(t: String): TextView = TextView(this).apply {
        text = t; textSize = Tokens.title; setTypeface(typeface, Typeface.BOLD); setPadding(0, 18, 0, 8)
    }

    private fun row(label: String, value: String): TextView = TextView(this).apply {
        text = "$label:  $value"; textSize = Tokens.body; setTextColor(Tokens.textPrimary); setPadding(0, 4, 0, 4)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t; textSize = Tokens.small; setTextColor(Tokens.textMuted); setPadding(0, 6, 0, 6)
    }
}
