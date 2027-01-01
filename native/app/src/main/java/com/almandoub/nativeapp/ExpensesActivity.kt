package com.almandoub.nativeapp

import android.graphics.Typeface
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.time.Instant
import java.time.LocalDate

/**
 * **المصروفات**: قايمة مصاريف الفترة وزرار إضافة. المصروف بند ومبلغ ويوم وملاحظة.
 *
 * - بيتخصم في **صافي الربح** بس (`Reports.profit`).
 * - **ما بيلمسش رصيد أي طرف**: المصروف مش فاتورة ولا سند، ومفيش له أثر على حسابات العملاء
 *   أو الموردين.
 * - البنود قابلة للتعديل: أي بند جديد بيتكتب بيتضاف لقايمة البنود ويظهر في المرة الجاية.
 */
class ExpensesActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var col: LinearLayout
    private lateinit var totalView: TextView
    private var from: String = ""
    private var to: String = ""
    /** **صفحة المصروفات**: بتزيد بدوسة «المزيد» — مش سقف ٥٠٠ بيقص الإجمالي. */
    private val pageSize = 50
    private var limit = 50

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **بوابة الدور**: الشاشة دي للي معاه المفتاح بس.
        if (StoreInfo.blocked(this, "expenses", "المصروفات")) return
        from = intent.getStringExtra("from") ?: (LocalDate.now(BackupStore.CAIRO).toString().take(7) + "-01")
        to = intent.getStringExtra("to") ?: LocalDate.now(BackupStore.CAIRO).toString()
        try {
            buildUi()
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
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(12), dp(8), dp(12), 0)
        }
        bar.addView(Tokens.action(this, "إضافة مصروف", primary = true).apply { setOnClickListener { add() } },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(Tokens.action(this, "طباعة").apply { setOnClickListener { output(false) } },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        // **مشاركة كـPDF** (#118): نفس ورقة الطباعة.
        bar.addView(Tokens.action(this, "مشاركة PDF").apply { setOnClickListener { output(true) } },
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(bar)

        val head = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(10), dp(16), 0)
        }
        head.addView(TextView(this).apply {
            text = "المصروفات"
            textSize = 20f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Tokens.textPrimary)
        })
        head.addView(TextView(this).apply {
            text = "الفترة: " + Period.custom(from, to).label
            textSize = 13f
            setTextColor(Tokens.textMuted)
        })
        totalView = TextView(this).apply {
            textSize = 26f
            setTypeface(typeface, Typeface.BOLD)
            setTextColor(Tokens.negative)
            setPadding(0, dp(8), 0, dp(4))
        }
        head.addView(totalView)
        root.addView(head)

        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(14), 0, dp(14), dp(40))
        }
        val scroll = ScrollView(this)
        scroll.addView(col)
        scroll.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        root.addView(scroll)
        setContentView(root)
        reload()
    }

    private fun reload() {
        col.removeAllViews()
        Thread {
            val list: List<BackupStore.ExpenseRow>
            val total: Double
            try {
                db = AndroidDb.get(this)
                list = db.expenses(from, to, limit)
                // **الإجمالي من مصدره**: نفس `expenseTotal` اللي تقرير الأرباح بيقرا منه —
                // مش مجموع الصفحة المعروضة.
                total = db.expenseTotal(from, to)
            } catch (e: Throwable) {
                runOnUiThread {
                    col.removeAllViews()
                    col.addView(TextView(this).apply { text = "مش قادر يقرا المصروفات: ${e.message}" })
                }
                return@Thread
            }
            runOnUiThread { paint(list, total) }
        }.start()
    }

    private fun paint(list: List<BackupStore.ExpenseRow>, total: Double) {
        col.removeAllViews()
        totalView.text = Paper.money(total)
        if (list.isEmpty()) {
            col.addView(TextView(this).apply {
                text = "مفيش مصروفات في الفترة دي. «إضافة مصروف» بتسجّل بند ومبلغ ويوم."
                textSize = 14f
                setTextColor(Tokens.textMuted)
                setPadding(0, dp(10), 0, dp(10))
            })
            return
        }
        for (e in list) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                setPadding(dp(10), dp(8), dp(10), dp(12))
            }
            Tokens.cardify(row)
            val texts = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
            }
            texts.addView(TextView(this).apply {
                text = if (e.category.isBlank()) e.description else e.category + " — " + e.description
                textSize = 15f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Tokens.textPrimary)
            })
            texts.addView(TextView(this).apply {
                text = dateText(e.day)
                textSize = 12f
                setTextColor(Tokens.textMuted)
            })
            row.addView(texts, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(TextView(this).apply {
                text = Paper.money(e.amount)
                textSize = 17f
                setTypeface(typeface, Typeface.BOLD)
                setTextColor(Tokens.negative)
            })
            row.setOnClickListener { confirmDelete(e) }
            val params = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            params.setMargins(0, dp(4), 0, dp(4))
            row.layoutParams = params
            col.addView(row)
        }
        // **«المزيد» زي باقي القوايم**: القايمة بتكبر بدوسة بدل سقف ثابت.
        if (list.size >= limit) {
            col.addView(Tokens.action(this, "المزيد").apply {
                setOnClickListener {
                    limit += pageSize
                    reload()
                }
            })
        }
        col.addView(TextView(this).apply {
            text = "المصروف بيتخصم في صافي الربح بس، وما بيغيّرش رصيد أي عميل أو مورد. اضغط على المصروف تحذفه."
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(10), 0, 0)
        })
    }

    /** **كل المصروفات** للطباعة — بتكبر لحد ما ترجع أقل من الحد، فمفيش سقف بيقص. */
    private fun allExpenses(store: BackupStore): List<BackupStore.ExpenseRow> {
        var n = 500
        while (true) {
            val rows = store.expenses(from, to, n)
            if (rows.size < n) return rows
            n *= 2
        }
    }

    private fun confirmDelete(e: BackupStore.ExpenseRow) {
        Tokens.dialog(this)
            .setTitle("حذف مصروف")
            .setMessage(e.category + " — " + e.description + "\n" + Paper.money(e.amount) + " · " + dateText(e.day))
            .setNegativeButton("رجوع", null)
            .setPositiveButton("احذف") { _, _ ->
                Thread {
                    val ok = try { db.deleteExpense(e.id) } catch (t: Throwable) { false }
                    runOnUiThread {
                        if (!ok) Tokens.dialog(this).setMessage("المصروف مش موجود خلاص.").setPositiveButton("تمام", null).show()
                        reload()
                    }
                }.start()
            }
            .show()
    }

    /** إضافة: اليوم · المبلغ · البند · ملاحظة. البند من القايمة أو جديد. */
    private fun add() {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(8), dp(16), 0)
        }
        var day = LocalDate.now(BackupStore.CAIRO).toString()
        val dayBtn = Tokens.action(this, "اليوم: " + dateText(day))
        dayBtn.setOnClickListener {
            val iso = try { LocalDate.parse(day) } catch (e: Throwable) { LocalDate.now(BackupStore.CAIRO) }
            android.app.DatePickerDialog(
                Tokens.dialogContext(this),
                { _, y, m, d ->
                    day = LocalDate.of(y, m + 1, d).toString()
                    dayBtn.text = "اليوم: " + dateText(day)
                },
                iso.year, iso.monthValue - 1, iso.dayOfMonth,
            ).show()
        }
        box.addView(dayBtn)
        val amount = Tokens.field(this, "المبلغ", InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL)
        box.addView(amount)
        val category = Tokens.field(this, "البند (إيجار · بترول …)")
        box.addView(category)
        val note = Tokens.field(this, "ملاحظة (اختياري)")
        box.addView(note)
        // بنود جاهزة من اللي اتكتب قبل كده — الضغط عليها يحطها في الخانة.
        val cats = try { AndroidDb.get(this).expenseCategories() } catch (e: Throwable) { emptyList() }
        val chips = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, dp(6), 0, 0)
        }
        var line: LinearLayout? = null
        for ((idx, c) in cats.withIndex()) {
            if (idx % 3 == 0) {
                line = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
                chips.addView(line)
            }
            val chip = Tokens.chip(this, c, tappable = true)
            chip.setOnClickListener { category.setText(c) }
            line?.addView(chip, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                setMargins(dp(2), dp(2), dp(2), dp(2))
            })
        }
        box.addView(chips)

        Tokens.dialog(this)
            .setTitle("مصروف جديد")
            .setView(box)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("حفظ") { _, _ ->
                val value = Tokens.parseNumber(amount.text) ?: 0.0
                if (value <= 0.0) {
                    Tokens.dialog(this).setMessage("اكتب مبلغ أكبر من صفر.").setPositiveButton("تمام", null).show()
                    return@setPositiveButton
                }
                val cat = category.text.toString().trim().ifEmpty { "نثريات" }
                val desc = note.text.toString().trim().ifEmpty { cat }
                Thread {
                    val err = try {
                        val store = AndroidDb.get(this)
                        store.saveExpense(desc, cat, value, day)
                        store.addExpenseCategory(cat)
                        // **سطر واحد في سجل النشاط بعد نجاح الحفظ بس** — جوه `try` لوحده.
                        try {
                            ActivityLogWrite.record(
                                store,
                                null,
                                ActivityLogWrite.DOC_EXPENSE,
                                "إنشاء",
                                "مصروف · " + cat,
                                Tokens.money(value) + " — " + day + " — " + desc,
                            )
                        } catch (ignored: Throwable) {}
                        null
                    } catch (t: Throwable) {
                        t.message ?: "مش قادر يحفظ المصروف."
                    }
                    runOnUiThread {
                        if (err != null) {
                            Tokens.dialog(this).setMessage(err).setPositiveButton("تمام", null).show()
                            reload()
                        } else {
                            // **إعلان التخطي** بعد ما المصروف اتحفظ (المجانية بس)، وبعدين الشاشة بتتحدّث.
                            AdsInterstitial.afterSave(this, adsScreen) { reload() }
                        }
                    }
                }.start()
            }
            .show()
    }

    private fun output(share: Boolean) {
        Thread {
            val store = try { AndroidDb.get(this) } catch (e: Throwable) { null }
            val list = try { store?.let { allExpenses(it) } ?: emptyList() } catch (e: Throwable) { emptyList() }
            val total = try { store?.expenseTotal(from, to) ?: Money.round2(list.sumOf { it.amount }) } catch (e: Throwable) { Money.round2(list.sumOf { it.amount }) }
            val sheet = Reports.Sheet(
                Reports.Kind.PROFIT,
                "المصروفات",
                from,
                to,
                Reports.stamp(Instant.now()),
                listOf(
                    Reports.Line("عدد المصروفات", list.size.toString()),
                    Reports.Line("الإجمالي", Paper.money(total), strong = true, tone = Reports.Tone.BAD),
                ),
                listOf(
                    Reports.Block(
                        "المصروفات",
                        listOf("اليوم", "البند", "الملاحظة", "المبلغ"),
                        list.map { listOf(dateText(it.day), it.category, it.description, Paper.money(it.amount)) },
                        null,
                    ),
                ),
                "المصروفات بتتخصم في صافي الربح، وما بتغيّرش رصيد أي طرف.",
            )
            val html = Reports.html(sheet, StoreInfo.name(this), thermal = false)
            runOnUiThread {
                if (share) {
                    PdfShare.share(this, html, "تقرير-المصروفات")
                    return@runOnUiThread
                }
                val web = android.webkit.WebView(this)
                web.settings.javaScriptEnabled = false
                web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
                web.webViewClient = object : android.webkit.WebViewClient() {
                    override fun onPageFinished(view: android.webkit.WebView, url: String) {
                        val pm = getSystemService(PRINT_SERVICE) as android.print.PrintManager
                        pm.print("المصروفات", view.createPrintDocumentAdapter("expenses"), null)
                    }
                }
            }
        }.start()
    }
}
