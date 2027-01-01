package com.almandoub.nativeapp

import android.content.Intent
import android.graphics.Typeface
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **شاشة الطلبية أو عرض السعر**: الرأس والبنود والإجمالي، وزرار **«حوّل لفاتورة»**.
 *
 * التحويل بيعمل فاتورة حقيقية مستقلة (بسلسلة أرقام الفواتير) وبيعلّم المستند إنه اتحوّل؛
 * والزرار ما بيظهرش تاني بعدها. ولو الفاتورة اللي اتولدت اتحذفت، الزرار بيرجع يظهر ومعاه
 * سطر بيقول إن الفاتورة القديمة اتلغت.
 */
class DocumentActivity : ChildActivity() {

    private lateinit var docs: DocStore
    private var docId: String? = null
    private var busy = false
    private var firstResume = true

    /** أي تعديل أو تحويل في شاشة تانية لازم يبان هنا لما نرجع. */
    override fun onResume() {
        super.onResume()
        if (firstResume) {
            firstResume = false
            return
        }
        try {
            recreate()
        } catch (ignored: Throwable) {
        }
    }

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        docId = intent.getStringExtra("id")
        try {
            val store = AndroidDb.get(this)
            docs = DocStore(store.sql, store)
            build()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun build() {
        val id = docId
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(16), dp(16), dp(28))
        }
        val scroll = ScrollView(this)
        scroll.addView(col)
        if (id == null) {
            col.addView(line("مفيش مستند محدد"))
            setContentView(scroll)
            return
        }
        val d = docs.get(id)
        if (d == null) {
            col.addView(line("المستند مش موجود"))
            setContentView(scroll)
            return
        }
        col.setBackgroundColor(if (d.kind == DocKind.ORDER) Tokens.docOrderBg else Tokens.docQuoteBg)

        col.addView(TextView(this).apply {
            text = d.kind.label + " " + (if (d.number.isBlank()) d.id.take(8) else Tokens.ltr(d.number))
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setTypeface(Fonts.weight(this@DocumentActivity, Fonts.BOLD))
        })
        val statusRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, dp(6), 0, dp(6))
        }
        statusRow.addView(Tokens.pill(this, statusLabel(d.status), statusColor(d.status)))
        col.addView(statusRow)

        if (d.invoiceCanceled) {
            col.addView(warn("الفاتورة اللي كانت اتولدت من المستند ده اتلغت (اتشالت من الفواتير) — ينفع يتحوّل تاني"))
        }

        // رقم البطل: إجمالي المستند
        val hero = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Tokens.tile(this@DocumentActivity, Tokens.navy1, Tokens.navy2)
            setPadding(dp(16), dp(16), dp(16), dp(16))
        }
        val plate = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Tokens.plate(this@DocumentActivity, Tokens.cream1, Tokens.border)
            setPadding(dp(24), dp(18), dp(24), dp(28))
        }
        plate.addView(TextView(this).apply {
            text = Tokens.moneyLtr(d.total)
            textSize = Tokens.heroNumber
            setTypeface(Fonts.weight(this@DocumentActivity, Fonts.BLACK))
            setTextColor(Tokens.creamNumber)
            gravity = Gravity.CENTER
        })
        plate.addView(TextView(this).apply {
            text = "إجمالي " + d.kind.label
            textSize = Tokens.caption
            setTypeface(Fonts.weight(this@DocumentActivity, Fonts.BOLD))
            setTextColor(Tokens.creamLabel)
            gravity = Gravity.CENTER
        })
        hero.addView(plate)
        col.addView(hero, LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { setMargins(0, dp(8), 0, dp(8)) })

        col.addView(line("الطرف: " + d.partyName.ifBlank { "—" }))
        col.addView(line("التاريخ: " + dateText(d.createdAt)))
        if (!d.deliveryDate.isNullOrBlank()) col.addView(line("التسليم: " + dateText(d.deliveryDate)))
        if (d.converted) col.addView(line("اتحوّل لفاتورة: " + Tokens.ltr(d.invoiceNumber ?: "")))

        col.addView(title("الأصناف (${d.lines.size})"))
        for (l in d.lines) {
            col.addView(line(l.productName + " · " + Paper.qtyText(l.qty) + " × " + money(l.price) + " = " + money(l.total)))
        }
        val totals = Tokens.card(this)
        totals.addView(row("مجموع البنود", money(d.linesTotal)))
        if (Math.abs(d.discount) > 0.004) totals.addView(row("الخصم", money(d.discount)))
        for (e in d.extras) if (Math.abs(e.amount) > 0.004) totals.addView(row(e.name.ifBlank { "إضافات" }, money(e.amount)))
        totals.addView(row("الإجمالي", money(d.total)))
        if (d.qtyTotal > 0) totals.addView(row("إجمالي الكمية", Paper.qtyText(d.qtyTotal)))
        col.addView(totals)

        val notes = d.notes
        if (!notes.isNullOrBlank()) {
            col.addView(title("ملاحظات"))
            col.addView(line(notes))
        }

        // ——— الزراير ———
        val actions = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(0, dp(12), 0, 0)
        }
        if (d.converted) {
            // **الزرار ما بيظهرش تاني** بعد التحويل — والفاتورة بتتفتح من هنا.
            actions.addView(Tokens.action(this, "افتح الفاتورة " + (d.invoiceNumber ?: ""), primary = true).apply {
                setOnClickListener {
                    d.invoiceId?.let { startActivity(Intent(this@DocumentActivity, InvoiceActivity::class.java).putExtra("id", it)) }
                }
            })
        } else if (d.status != "canceled") {
            actions.addView(Tokens.action(this, "حوّل لفاتورة", primary = true).apply {
                setOnClickListener { askConvert(d) }
            })
        }
        val row1 = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        row1.addView(Tokens.action(this, "تعديل").apply {
            setOnClickListener {
                startActivity(
                    Intent(this@DocumentActivity, NewDocumentActivity::class.java)
                        .putExtra("id", d.id)
                        .putExtra("kind", d.kind.table)
                )
            }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row1.addView(Tokens.action(this, "مشاركة").apply { setOnClickListener { share(d) } }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        actions.addView(row1)

        val row2 = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        row2.addView(Tokens.action(this, "طباعة").apply { setOnClickListener { printPaper(d) } }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row2.addView(Tokens.action(this, "طباعة حرارية").apply { setOnClickListener { printThermal(d) } }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        actions.addView(row2)

        val row3 = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        if (!d.converted && d.status != "canceled") {
            row3.addView(Tokens.action(this, "إلغاء المستند").apply {
                setOnClickListener {
                    Tokens.dialog(this@DocumentActivity)
                        .setMessage("هيتعلّم «ملغية» ويفضل في القايمة بلونه — مش هيتشال. متأكد؟")
                        .setNegativeButton("رجوع", null)
                        .setPositiveButton("الغي") { _, _ ->
                            docs.cancel(d.id)
                            recreate()
                        }
                        .show()
                }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        if (StoreInfo.canDelete(this)) {
            row3.addView(Tokens.action(this, "احذف").apply {
                setOnClickListener {
                    val extra = if (d.converted) "\nالفاتورة " + (d.invoiceNumber ?: "") + " مش هتتمسح — دي شاشة الفواتير." else ""
                    Tokens.dialog(this@DocumentActivity)
                        .setMessage("هيتشال " + d.kind.label + " " + d.number + " من القايمة." + extra + "\nمتأكد؟")
                        .setNegativeButton("رجوع", null)
                        .setPositiveButton("احذف") { _, _ ->
                            docs.delete(d.id)
                            finish()
                        }
                        .show()
                }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        actions.addView(row3)
        col.addView(actions)

        setContentView(scroll)
    }

    /**
     * **التحويل بضغطة**: سؤال واحد الأول، نقدي ولا آجل، وبعدها التحويل بيحصل مرة واحدة في القاعدة
     * (`DocStore.convert`). المناديب بيسألوا السؤال ده في كل طلبية، والافتراضي «آجل» (الدفع بعدين)،
     * ولو نقدي الفاتورة بتتولد مدفوعة بالكامل.
     */
    private fun askConvert(d: DocStore.Doc) {
        if (busy) return
        Tokens.dialog(this)
            .setTitle("الفاتورة نقدي ولا آجل؟")
            .setItems(arrayOf("آجل — الدفع بعدين", "نقدي — مدفوعة بالكامل")) { _, which ->
                convertNow(d, if (which == 1) "cash_sale" else "credit_sale")
            }
            .setNegativeButton("رجوع", null)
            .show()
    }

    private fun convertNow(d: DocStore.Doc, invoiceType: String) {
        if (busy) return
        val cash = invoiceType == "cash_sale"
        Tokens.dialog(this)
            .setMessage(
                "هتتعمل فاتورة بيع " + (if (cash) "نقدي مدفوعة بالكامل" else "آجل") + " بإجمالي " + money(d.total) +
                    " (" + d.lines.size + " بند) وبرقم من سلسلة الفواتير." +
                    "\nالأرقام والمخزون هيتحركوا ساعتها — مش قبل كده."
            )
            .setNegativeButton("رجوع", null)
            .setPositiveButton("حوّل") { _, _ ->
                busy = true
                val progress = android.app.ProgressDialog.show(this, "", "بيحوّل…", true, false)
                Thread {
                    val result = try {
                        docs.convert(d.id, invoiceType)
                    } catch (e: Throwable) {
                        DocStore.Conversion(false, null, null, "ماحوّلش: " + (e.message ?: e.javaClass.simpleName))
                    }
                    runOnUiThread {
                        progress.dismiss()
                        busy = false
                        val builder = Tokens.dialog(this).setMessage(result.message)
                        if (result.ok) {
                            builder.setPositiveButton("افتح الفاتورة") { _, _ ->
                                result.invoiceId?.let {
                                    startActivity(Intent(this, InvoiceActivity::class.java).putExtra("id", it))
                                }
                                recreate()
                            }
                            builder.setNegativeButton("تمام", { _, _ -> recreate() })
                        } else {
                            builder.setPositiveButton("تمام", null)
                            if (result.invoiceId != null) {
                                builder.setNeutralButton("افتح الفاتورة") { _, _ ->
                                    startActivity(Intent(this, InvoiceActivity::class.java).putExtra("id", result.invoiceId))
                                }
                            }
                        }
                        builder.show()
                    }
                }.start()
            }
            .show()
    }

    private fun share(d: DocStore.Doc) {
        val text = DocumentPaper.shareText(d, StoreInfo.name(this), StoreInfo.phone(this))
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
        }
        startActivity(Intent.createChooser(intent, "مشاركة " + d.kind.label))
    }

    private fun printPaper(d: DocStore.Doc) {
        val html = DocumentPaper.printHtml(d, StoreInfo.name(this), StoreInfo.phone(this))
        printHtml(html, d.kind.label + " " + d.number, "doc-" + d.number)
    }

    private fun printThermal(d: DocStore.Doc) {
        val html = DocumentPaper.thermalHtml(d, StoreInfo.name(this), StoreInfo.phone(this))
        printHtml(html, d.kind.label + " " + d.number, "doc-thermal-" + d.number)
    }

    /** نفس مسار الطباعة اللي الفاتورة بتستخدمه: WebView ← مدير الطباعة في أندرويد. */
    private fun printHtml(html: String, title: String, jobName: String) {
        val web = android.webkit.WebView(this)
        web.settings.javaScriptEnabled = false
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
        web.webViewClient = object : android.webkit.WebViewClient() {
            override fun onPageFinished(view: android.webkit.WebView, url: String) {
                val pm = getSystemService(android.content.Context.PRINT_SERVICE) as android.print.PrintManager
                val adapter = view.createPrintDocumentAdapter(jobName)
                pm.print(title, adapter, null)
            }
        }
    }

    private fun statusLabel(status: String): String = when (status) {
        "done" -> "اتحوّلت لفاتورة"
        "canceled" -> "ملغية"
        else -> "مفتوحة"
    }

    private fun statusColor(status: String): Int = when (status) {
        "done" -> Tokens.positive
        "canceled" -> Tokens.textMuted
        else -> Tokens.warningDark
    }

    private fun money(v: Double): String = Tokens.money(v)

    private fun title(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 17f
        setTypeface(typeface, Typeface.BOLD)
        setPadding(0, dp(14), 0, dp(6))
    }

    private fun line(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 15f
        setTextColor(Tokens.textPrimary)
        setPadding(0, dp(4), 0, dp(4))
    }

    private fun row(label: String, value: String): TextView = TextView(this).apply {
        text = label + ":  " + value
        textSize = 15f
        setTextColor(Tokens.textPrimary)
        setPadding(0, dp(4), 0, dp(4))
        gravity = Gravity.START
    }

    private fun warn(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 13f
        setTextColor(Tokens.negative)
        setPadding(0, dp(6), 0, dp(6))
    }
}
