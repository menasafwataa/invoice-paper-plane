package com.almandoub.nativeapp

import android.content.Intent
import android.graphics.Typeface
import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.time.Instant
import java.time.LocalDate

/**
 * **شاشة التقارير بأقسام** (طلب مينا من صور MicroPOS): المتجر · المبيعات · المشتريات · المخزون ·
 * الحسابات · الضرائب — كل قسم بعنوانه وأيقونته، وكل تقرير في سطر بايقونة ملوّنة.
 *
 * **الفترة فوق الشاشة مرة واحدة** (النهاردة · الأسبوع · الشهر · السنة · من/إلى)، وكل تقرير
 * بيتفتح منها بياخد نفس الفترة — فمفيش تقريرين على الشاشة بفترتين مختلفين.
 *
 * الشاشة بتفتح فورًا: مفيش قراءة قاعدة هنا، القراءة بتحصل جوه كل تقرير لما يتفتح.
 */
class ReportsActivity : ChildActivity() {

    private lateinit var col: LinearLayout
    private lateinit var periodLine: TextView
    private lateinit var fromBtn: Button
    private lateinit var toBtn: Button
    private var anchor: String = LocalDate.now(BackupStore.CAIRO).toString()
    private var from: String = ""
    private var to: String = ""
    private var preset: String = "month"

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        from = anchor.substring(0, 7) + "-01"
        to = anchor
        try {
            buildUi()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
        // آخر يوم فيه حركة على الجهاز = الفترة الافتراضية (عشان الشاشة ما تفتحش على فترة فاضية).
        Thread {
            val day = try { AndroidDb.get(this).lastActivityDay() } catch (e: Throwable) { null }
            if (day != null && day.length == 10) {
                runOnUiThread {
                    anchor = day
                    applyPreset(preset)
                }
            }
        }.start()
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }

        // ——— الفترة: مرة واحدة فوق الشاشة، وكل تقرير بياخدها ———
        val bar1 = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(10), dp(8), dp(10), 0)
        }
        for ((key, label) in listOf(
            "today" to "النهاردة",
            "week" to "الأسبوع",
            "month" to "الشهر",
            "year" to "السنة",
        )) {
            bar1.addView(Tokens.action(this, label).apply { setOnClickListener { applyPreset(key) } },
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                    setMargins(dp(2), 0, dp(2), 0)
                })
        }
        root.addView(bar1)

        val bar2 = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(10), dp(6), dp(10), 0)
        }
        fromBtn = Tokens.action(this, "من")
        toBtn = Tokens.action(this, "إلى")
        fromBtn.setOnClickListener { pick(from, "من") { from = it; preset = "custom"; refresh() } }
        toBtn.setOnClickListener { pick(to, "إلى") { to = it; preset = "custom"; refresh() } }
        bar2.addView(fromBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar2.addView(toBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(bar2)

        periodLine = TextView(this).apply {
            textSize = 15f
            setTextColor(Tokens.textPrimary)
            setTypeface(typeface, Typeface.BOLD)
            setPadding(dp(14), dp(8), dp(14), dp(4))
        }
        root.addView(periodLine)

        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(12), 0, dp(12), dp(40))
        }
        val scroll = ScrollView(this)
        scroll.addView(col)
        scroll.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        root.addView(scroll)
        setContentView(root)
        refresh()
    }

    private fun applyPreset(key: String) {
        preset = key
        val p = when (key) {
            "today" -> Period.today(anchor)
            "week" -> Period.week(anchor)
            "year" -> Period.year(anchor)
            "all" -> Period.all(anchor)
            else -> Period.month(anchor)
        }
        from = p.from
        to = p.to
        refresh()
    }

    private fun refresh() {
        val p = Period.custom(from, to)
        from = p.from
        to = p.to
        fromBtn.text = "من " + dateText(p.from)
        toBtn.text = "إلى " + dateText(p.to)
        periodLine.text = "الفترة: " + p.label
        col.removeAllViews()

        // ——— المتجر ———
        section("المتجر", R.drawable.ic_store, Tokens.accentDark)
        // **التقرير الوحيد المجاني** (قرار مينا ٢ يناير ٢٠٢٧). التحليل المتقدم جواه هو اللي مدفوع.
        report("تقرير المبيعات والأرباح", "تكلفة · مبيعات · كمية · أرباح · مرتجع · خصم · مصروفات · صافي الربح", R.drawable.ic_cart, Tokens.accent, Reports.Kind.PROFIT, paid = false)
        link("تصدير Excel", "مبيعات · مشتريات · كشف حساب · مخزون · أصناف · صافي الربح (مدفوع)", R.drawable.ic_sheet, Tokens.greenDark, paid = true) {
            startActivity(Intent(this, ExcelExportActivity::class.java).putExtra("from", from).putExtra("to", to))
        }

        // ——— المبيعات ———
        section("المبيعات", R.drawable.ic_cart, Tokens.skyDark)
        report("المبيعات حسب العميل", "بيع ومرتجع ومحصّل ورصيد كل عميل", R.drawable.ic_accounts, Tokens.info, Reports.Kind.BY_CUSTOMER)
        report("المبيعات حسب مندوب المبيعات", "بيع ومرتجع وصافي كل مندوب", R.drawable.ic_employee, Tokens.violetDark, Reports.Kind.BY_REP)
        link("عمولات المناديب", "النسبة والمبلغ الثابت والعمولة المتجمّدة على كل مستند", R.drawable.ic_percent, Tokens.violetDark, paid = true) {
            startActivity(Intent(this, RepCommissionsActivity::class.java))
        }

        // ——— مبيعات المنتجات بالمدة ———
        section("مبيعات المنتجات بالمدة", R.drawable.ic_inventory, Tokens.greenDark)
        report("يومي", null, R.drawable.ic_calendar, Tokens.positive, Reports.Kind.PRODUCTS_DAY)
        report("أسبوعي", null, R.drawable.ic_calendar, Tokens.positive, Reports.Kind.PRODUCTS_WEEK)
        report("شهري", null, R.drawable.ic_calendar, Tokens.positive, Reports.Kind.PRODUCTS_MONTH)
        report("سنوي", null, R.drawable.ic_calendar, Tokens.positive, Reports.Kind.PRODUCTS_YEAR)

        // ——— الفواتير ———
        section("الفواتير", R.drawable.ic_orders, Tokens.skyDark)
        report("الفواتير حسب المدة الزمنية", "كل مستند برقمه وتاريخه وطرفه وإجماليه", R.drawable.ic_orders, Tokens.info, Reports.Kind.INVOICES)

        // ——— المشتريات ———
        section("المشتريات", R.drawable.ic_truck, Tokens.purchase)
        report("المشتريات حسب المورد", "مشتريات ومرتجع ومدفوع ورصيد كل مورد", R.drawable.ic_truck, Tokens.purchase, Reports.Kind.BY_SUPPLIER)

        // ——— المخزون ———
        section("المخزون", R.drawable.ic_inventory, Tokens.mangoDark)
        link("المخزون الحالي", "الأصناف والكميات وحد الطلب", R.drawable.ic_inventory, Tokens.warningDark, paid = true) {
            startActivity(Intent(this, InventoryActivity::class.java))
        }
        link("تقرير الصلاحيات", "اللي انتهى واللي فاضله ٣٠ · ٦٠ · ٩٠ يوم", R.drawable.ic_shield, Tokens.mangoDark, paid = true) {
            startActivity(Intent(this, ExpiryReportActivity::class.java))
        }

        // ——— الحسابات ———
        section("الحسابات", R.drawable.ic_ledger, Tokens.coralDark)
        link("المصروفات", "سجّل مصروف واعرف مصاريف الفترة", R.drawable.ic_expense, Tokens.negative) {
            startActivity(Intent(this, ExpensesActivity::class.java).putExtra("from", from).putExtra("to", to))
        }
        report(
            "العملاء اللي عليهم فلوس", "كل عميل عليه باقي — الأكبر الأول، بإجمالي واحد",
            R.drawable.ic_ledger, Tokens.coralDark, Reports.Kind.DEBTORS,
            permissionKey = "party_balances",
        )
        report(
            "أعمار الديون", "٣٠ · ٦٠ · ٩٠ · أكتر — على العملاء وللموردين",
            R.drawable.ic_calendar, Tokens.coralDark, Reports.Kind.AGING,
            feature = PaidFeature.AGING, permissionKey = "party_balances",
        )
        link("كشف الحسابات", "أرصدة العملاء والموردين وكشف كل واحد", R.drawable.ic_ledger, Tokens.warningDark, paid = true) {
            startActivity(Intent(this, PartiesActivity::class.java))
        }

        // ——— الضرائب ———
        section("الضرائب", R.drawable.ic_tax, Tokens.negativeDark)
        report("تقرير الضريبة", "ضريبة البيع - ضريبة المرتجع - ضريبة المشتريات", R.drawable.ic_tax, Tokens.negative, Reports.Kind.TAX)
    }

    private fun section(title: String, icon: Int, color: Int) {
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(4), dp(18), dp(4), dp(6))
        }
        head.addView(chip(icon, color))
        head.addView(TextView(this).apply {
            text = title
            textSize = 18f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Tokens.textPrimary)
            setPadding(dp(10), dp(6), 0, 0)
        })
        col.addView(head)
    }

    /**
     * **شيب الأيقونة**: مربع ملوّن فيه **صورة** مش حرف.
     *
     * الحروف الهندسية اللي كانت هنا (◉ ▤ ◔ ▦ ▥ ▣ ◫ ☰ ☺ ☷ ▼ ▬ ◷) حروف من خط الجهاز —
     * والجهاز اللي خطه مالوش الشكل ده بيرسم مكانها مربع أو دايرة فاضية. الأيقونات دي vector
     * في `res/drawable`، فشكلها واحد على كل جهاز وبتتلوّن بلون الشيب.
     */
    private fun chip(icon: Int, color: Int): LinearLayout = LinearLayout(this).apply {
        gravity = android.view.Gravity.CENTER
        background = android.graphics.drawable.GradientDrawable().apply {
            shape = android.graphics.drawable.GradientDrawable.RECTANGLE
            cornerRadius = 10f * resources.displayMetrics.density
            setColor(color)
        }
        layoutParams = LinearLayout.LayoutParams(dp(34), dp(34))
        addView(
            android.widget.ImageView(this@ReportsActivity).apply {
                setImageResource(icon)
                setColorFilter(android.graphics.Color.WHITE)
                layoutParams = LinearLayout.LayoutParams(dp(20), dp(20))
            },
        )
    }

    /** سطر تقرير: أيقونة ملوّنة + اسم + وصف، وبيفتح التقرير بنفس الفترة. */
    /**
     * **صف تقرير** (٢ يناير ٢٠٢٧): «تقرير المبيعات والأرباح» هو **المجاني الوحيد**، وكل تقرير
     * تاني مدفوع. المدفوع **بيفضل ظاهر** وعليه شارة «مدفوع»، ودوسه بيقول إنه محتاج تفعيل —
     * ممنوع يتخفي (قاعدة مينا).
     */
    private fun report(
        title: String,
        subtitle: String?,
        icon: Int,
        color: Int,
        kind: Reports.Kind,
        paid: Boolean = true,
        feature: PaidFeature = PaidFeature.PAID_REPORTS,
        /** **مفتاح الصلاحية** اللي التقرير بيعرض أرقامه — التقارير اللي فيها أرصدة مش «تقارير» بس. */
        permissionKey: String? = null,
    ) {
        val row = row(title, subtitle, icon, color, paid = paid)
        row.setOnClickListener {
            // **البوابة قبل فتح الشاشة**: النافذة اللي فيها السبب بتظهر هنا في القايمة، فمفيش
            // شاشة بتفتح وتقفل ورا نافذة (العيب اللي كان بيخلي الزرار يبان ميت).
            if (paid && !PaidGate.check(this, feature)) return@setOnClickListener
            // **عيب ٢٥**: تقرير أرصدة بيتقفل بمفتاح الأرصدة، مش بمفتاح التقارير.
            if (permissionKey != null && !StoreInfo.can(this, permissionKey)) {
                Tokens.dialog(this)
                    .setTitle("مقفولة لدورك")
                    .setMessage(StoreInfo.refusalForPermission(this, permissionKey) ?: "الأرصدة مقفولة لدورك.")
                    .setNegativeButton("تمام", null)
                    .show()
                return@setOnClickListener
            }
            startActivity(
                Intent(this, ReportScreenActivity::class.java)
                    .putExtra("kind", kind.name)
                    .putExtra("from", from)
                    .putExtra("to", to),
            )
        }
        col.addView(row)
    }

    private fun link(title: String, subtitle: String?, icon: Int, color: Int, paid: Boolean = false, go: () -> Unit) {
        val row = row(title, subtitle, icon, color, paid = paid)
        row.setOnClickListener {
            if (paid && !PaidGate.check(this, PaidFeature.PAID_REPORTS)) return@setOnClickListener
            go()
        }
        col.addView(row)
    }

    /** شارة صغيرة «مدفوع» — نفس شكل شيب العملة في الرئيسية. */
    private fun pill(label: String): TextView {
        val d = resources.displayMetrics.density
        return TextView(this).apply {
            text = label
            textSize = 10f
            setTextColor(Tokens.mangoDark)
            setTypeface(typeface, Typeface.BOLD)
            setPadding((7 * d).toInt(), (3 * d).toInt(), (7 * d).toInt(), (4 * d).toInt())
            background = android.graphics.drawable.GradientDrawable().apply {
                cornerRadius = 7f * d
                setColor(Tokens.surfaceAlt)
                setStroke((1 * d).toInt(), Tokens.border)
            }
            layoutParams = LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
            ).apply { setMargins((4 * d).toInt(), 0, 0, 0) }
        }
    }

    private fun row(title: String, subtitle: String?, icon: Int, color: Int, paid: Boolean = false): LinearLayout {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(10), dp(8), dp(10), dp(12))
        }
        Tokens.cardify(box)
        box.addView(chip(icon, color))
        val texts = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(10), 0, 0, 0)
        }
        texts.addView(TextView(this).apply {
            text = title
            textSize = 16f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Tokens.textPrimary)
        })
        if (!subtitle.isNullOrBlank()) texts.addView(TextView(this).apply {
            text = subtitle
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(3), 0, 0)
        })
        box.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        // **شارة «مدفوع»**: التقارير المقفولة بتفضل في مكانها ومعاها الشارة — مش مستخبية.
        if (paid) box.addView(pill("مدفوع"))
        val params = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
        params.setMargins(0, dp(4), 0, dp(4))
        box.layoutParams = params
        return box
    }

    private fun pick(initial: String, title: String, onPick: (String) -> Unit) {
        val iso = try {
            LocalDate.parse(initial)
        } catch (e: Throwable) {
            LocalDate.now(BackupStore.CAIRO)
        }
        val dlg = android.app.DatePickerDialog(
            Tokens.dialogContext(this),
            { _, y, m, d -> onPick(LocalDate.of(y, m + 1, d).toString()) },
            iso.year, iso.monthValue - 1, iso.dayOfMonth,
        )
        dlg.setTitle(title)
        dlg.show()
    }
}
