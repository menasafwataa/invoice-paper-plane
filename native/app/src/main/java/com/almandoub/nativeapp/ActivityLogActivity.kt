package com.almandoub.nativeapp

import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **السجل العام** (#183): كل اللي اتعمل في البرنامج — الأحدث الأول، بفلاتر **النوع** و**الفترة**
 * و**مين**.
 *
 * قاعدة الويب (`activity.tsx`): سطر لكل تغيير، واسم الكيان والفعل بالعربي، والأحدث فوق. الشاشة
 * **قراءة بس**: ما بتحسبش ولا بتغيّر أي رقم — بتقرا `activity_log` زي ما هو مكتوب.
 *
 * الصفوف بتتجاب على صفحات (٢٠٠) لأن السجل بيكبر مع كل تعديل؛ «المزيد» بتكمّل من غير ما تعيد قراءة
 * اللي فوق.
 */
class ActivityLogActivity : ChildActivity() {

    private companion object {
        const val PAGE = 200
        val KINDS = listOf(
            null to "الكل",
            "invoice" to "الفواتير",
            "voucher" to "السندات",
            "item" to "الأصناف",
            "expense" to "المصروفات",
            "party" to "الأطراف",
            "price_list" to "قوايم الأسعار",
            "message" to "الرسائل",
        )
        val PERIODS = listOf(
            "all" to "الكل",
            "today" to "النهاردة",
            "week" to "آخر ٧ أيام",
            "month" to "الشهر ده",
        )
    }

    private lateinit var db: BackupStore
    private lateinit var col: LinearLayout
    private lateinit var count: TextView
    private lateinit var more: TextView
    private var kind: String? = null
    private var period = "all"
    private var who: String? = null
    private var shown = 0
    private var exhausted = false
    private var loading = false
    private val kindButtons = LinkedHashMap<String?, TextView>()
    private val periodButtons = LinkedHashMap<String, TextView>()
    private lateinit var whoBtn: TextView

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **`audit`**: سجل النشاط بيوري كل حركة وكل مبلغ في البرنامج.
        if (StoreInfo.blocked(this, "audit", "سجل النشاط")) return
        try {
            db = AndroidDb.get(this)
            buildUi()
            reload()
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
            text = "سجل النشاط"
            textSize = 20f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setTextColor(Tokens.textPrimary)
        })
        count = TextView(this).apply {
            text = "بيقرا…"
            textSize = 13f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(4), 0, 0)
        }
        head.addView(count)
        root.addView(head)

        // **فلتر النوع**: زرار لكل كيان، واللي مختار بيتلوّن.
        val kindRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(10), dp(4), dp(10), 0)
        }
        for ((key, label) in KINDS) {
            val b = Tokens.action(this, label)
            b.setOnClickListener {
                kind = key
                paintChips()
                reload()
            }
            kindButtons[key] = b
            kindRow.addView(b, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(2), 0, dp(2), 0) })
        }
        root.addView(kindRow)

        val periodRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(10), dp(4), dp(10), 0)
        }
        for ((key, label) in PERIODS) {
            val b = Tokens.action(this, label)
            b.setOnClickListener {
                period = key
                paintChips()
                reload()
            }
            periodButtons[key] = b
            periodRow.addView(b, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(2), 0, dp(2), 0) })
        }
        root.addView(periodRow)

        whoBtn = Tokens.action(this, "مين: الكل")
        whoBtn.setOnClickListener { pickWho() }
        root.addView(whoBtn)

        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(8), dp(16), dp(40))
        }
        val scroll = ScrollView(this)
        scroll.addView(col)
        scroll.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        root.addView(scroll)

        more = Tokens.action(this, "المزيد")
        more.setOnClickListener { loadMore() }
        root.addView(more)
        setContentView(root)
        paintChips()
    }

    private fun paintChips() {
        for ((key, b) in kindButtons) paint(b, key == kind)
        for ((key, b) in periodButtons) paint(b, key == period)
        whoBtn.text = "مين: " + (who ?: "الكل")
    }

    private fun paint(b: TextView, on: Boolean) {
        b.alpha = if (on) 1f else 0.55f
        b.setTypeface(null, if (on) android.graphics.Typeface.BOLD else android.graphics.Typeface.NORMAL)
    }

    private fun pickWho() {
        val names = try { db.logWho() } catch (e: Throwable) { emptyList() }
        val options = ArrayList<String>()
        options.add("الكل")
        options.addAll(names)
        Tokens.dialog(this)
            .setTitle("مين عمل الحركة؟")
            .setItems(options.toTypedArray()) { _, i ->
                who = if (i == 0) null else options[i]
                paintChips()
                reload()
            }
            .setNegativeButton("إلغاء", null)
            .show()
    }

    private fun reload() {
        col.removeAllViews()
        shown = 0
        exhausted = false
        count.text = "بيقرا…"
        loadMore()
    }

    /** حدود الفترة بالملي — «النهاردة» من نص الليل بتوقيت القاهرة زي باقي البرنامج. */
    private fun periodBounds(): Pair<Long?, Long?> {
        val now = java.time.Instant.now().atZone(BackupStore.CAIRO)
        val startOfToday = now.toLocalDate().atStartOfDay(BackupStore.CAIRO).toInstant().toEpochMilli()
        return when (period) {
            "today" -> startOfToday to null
            "week" -> (startOfToday - 6L * 24 * 60 * 60 * 1000) to null
            "month" -> now.withDayOfMonth(1).toLocalDate().atStartOfDay(BackupStore.CAIRO).toInstant().toEpochMilli() to null
            else -> null to null
        }
    }

    private fun loadMore() {
        if (loading || exhausted) return
        loading = true
        val k = kind
        val w = who
        val (fromMs, toMs) = periodBounds()
        Thread {
            val rows = try {
                db.logPage(shown, PAGE, docType = k, fromMs = fromMs, toMs = toMs, who = w)
            } catch (e: Throwable) {
                emptyList()
            }
            runOnUiThread {
                for (r in rows) col.addView(line(r))
                shown += rows.size
                if (rows.size < PAGE) exhausted = true
                count.text = if (shown == 0) "مفيش حركة في الفلتر ده" else "بيوري $shown حركة" + if (exhausted) "" else " · فيه أقدم"
                more.visibility = if (exhausted) View.GONE else View.VISIBLE
                loading = false
            }
        }.start()
    }

    /** «٢٦-١٢-٢٠٢٦ · ١٤:٣٠ · تعديل · الإجمالي: كان ١٠٠ · بقى ١٢٠ · محلي». */
    private fun line(r: BackupStore.LogRow): TextView {
        val stamp = ActivityLogView.stampText(r.atIso)
        val field = r.field.ifBlank { "المستند" }
        val move = when {
            r.oldValue.isNullOrBlank() && r.newValue.isNullOrBlank() -> ""
            r.oldValue.isNullOrBlank() -> ": " + r.newValue
            r.newValue.isNullOrBlank() -> ": كان " + r.oldValue + " · اتشال"
            else -> ": كان " + r.oldValue + " · بقى " + r.newValue
        }
        val whoText = if (r.who.isBlank() || r.who == "محلي") "" else " · " + r.who
        val text = (if (stamp.isBlank()) "" else stamp + " · ") + r.action.ifBlank { "تعديل" } + " · " + field + move + whoText
        return TextView(this).apply {
            this.text = text
            textSize = 13f
            setTextColor(Tokens.textSecondary)
            setPadding(0, dp(6), 0, dp(6))
            gravity = Gravity.START
        }
    }
}
