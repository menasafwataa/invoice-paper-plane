package com.almandoub.nativeapp

import android.app.Activity
import android.graphics.Color
import android.graphics.Typeface
import android.os.Bundle
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.almandoub.nativeapp.printing.PrintAction
import com.almandoub.nativeapp.printing.PrinterStore
import com.almandoub.nativeapp.printing.Receipts
import com.almandoub.nativeapp.printing.SheetAction

/**
 * شاشة الفاتورة: الرأس والبنود والأرقام — كل رقم منها جاي من طبقة الرقم الواحد (`BackupStore`)،
 * ومفيش رقم بيتحسب هنا. اللي مش مقدر يتحسب بيتكتب سببه بدل ما يتحسب تخمين.
 */
class InvoiceActivity : ChildActivity() {

    private var firstResume = true

    /** الشاشة بتقرا من القاعدة كل مرة، فأي حفظ في شاشة تانية لازم يبان هنا لما نرجع. */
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

        if (id == null) {
            col.addView(line("مفيش فاتورة محددة"))
            setContentView(scroll)
            return
        }

        // **الفاتورة بره الـmain thread** (١ يناير ٢٠٢٧): الشاشة بترسم الأول والقراءة في الخلفية.
        setContentView(scroll)
        Thread {
            var err: String? = null
            val detail = try {
                AndroidDb.get(this).invoiceDetail(id)
            } catch (e: Throwable) {
                err = e.message
                null
            }
            runOnUiThread {
                if (detail == null) {
                    col.addView(line(if (err != null) "مش قادر يقرا الفاتورة: $err" else "الفاتورة مش موجودة في القاعدة"))
                    return@runOnUiThread
                }
                fillInvoice(col, detail)
            }
        }.start()
    }


    private fun fillInvoice(col: LinearLayout, detail: BackupStore.InvoiceDetail) {
        // **الفاتورة مش بتاعة المستخدم الحالي** (١ يناير ٢٠٢٧): المندوب بيشوف مستنداته هو بس.
        // قبل كده أي حد عنده المعرّف كان بيفتح أي فاتورة ويشوف أرقامها وزراراتها — يعني شغل زميله.
        if (!StoreInfo.canSee(this, detail.repId)) {
            col.addView(title("فاتورة " + (if (detail.number.isBlank()) detail.id.take(8) else Tokens.ltr(detail.number))))
            col.addView(warn("الفاتورة دي مش على حسابك — المندوب بيشوف فواتيره هو بس."))
            return
        }
        col.addView(title("فاتورة " + (if (detail.number.isBlank()) "بدون رقم · " + detail.id.take(8) else Tokens.ltr(detail.number))))
        // **بوابة واحدة للتلاتة** (١ يناير ٢٠٢٧): التعديل والحذف والنسخ على مفتاح
        // `invoice_edit_delete`، ومقفول على المندوب والمشرف افتراضيًا (تسلسل ٢٦ ديسمبر) —
        // صاحب الحساب يفتحه من شاشة الصلاحيات. قبل كده الحذف بس هو اللي كان بيتفحص.
        val mayEdit = StoreInfo.canEditInvoice(this)
        // **الحذف مفتاح تاني** (قرار مينا ١ يناير ٢٠٢٧): المندوب يصلّح غلطه في شغله، وما يمسحش.
        val mayDelete = StoreInfo.canDeleteInvoice(this)
        if (detail.kept) {
            if (!mayEdit) StoreInfo.refusalFor(this, DocAction.INVOICE_EDIT)?.let { col.addView(small(it)) }
            if (!mayDelete) StoreInfo.refusalFor(this, DocAction.INVOICE_DELETE)?.let { col.addView(small(it)) }
        }
        if (detail.kept && mayDelete) {
            col.addView(Tokens.action(this, "احذف الفاتورة").apply {
                setOnClickListener {
                    // فحص تاني عند الدوس: الزرار ممكن يكون ظاهر من قبل ما الدور يتغيّر.
                    if (!StoreInfo.canDeleteInvoice(this@InvoiceActivity)) {
                        Tokens.dialog(this@InvoiceActivity)
                            .setMessage(StoreInfo.refusalFor(this@InvoiceActivity, DocAction.INVOICE_DELETE))
                            .setPositiveButton("تمام", null).show()
                        return@setOnClickListener
                    }
                    Tokens.dialog(this@InvoiceActivity)
                        .setMessage("هتتشال الفاتورة ويتعدّل رصيد الطرف والمخزون. متأكد؟")
                        .setNegativeButton("رجوع", null)
                        .setPositiveButton("احذف") { _, _ ->
                            val refusal = AndroidDb.get(this@InvoiceActivity).deleteInvoice(detail.id)
                            if (refusal == null) finish() else Tokens.dialog(this@InvoiceActivity)
                                .setMessage(refusal).setPositiveButton("تمام", null).show()
                        }
                        .show()
                }
            })
        }
        if (detail.kept && mayEdit) {
            col.addView(
                Tokens.action(this, "تعديل الفاتورة", primary = true).apply {
                    setOnClickListener {
                        if (!StoreInfo.canEditInvoice(this@InvoiceActivity)) {
                            Tokens.dialog(this@InvoiceActivity)
                                .setMessage(StoreInfo.refusalFor(this@InvoiceActivity, DocAction.INVOICE_EDIT))
                                .setPositiveButton("تمام", null).show()
                            return@setOnClickListener
                        }
                        startActivity(
                            android.content.Intent(this@InvoiceActivity, NewInvoiceActivity::class.java)
                                .putExtra("id", detail.id)
                        )
                    }
                }
            )
        }
        // **رقم البطل**: إجمالي المستند في لوحة كريمي جوه بلاطة كحلي (وصفة الثمن).
        val hero = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Tokens.tile(this@InvoiceActivity, Tokens.navy1, Tokens.navy2)
            setPadding(16, 16, 16, 16)
        }
        val plate = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Tokens.plate(this@InvoiceActivity, Tokens.cream1, Tokens.border)
            setPadding(24, 18, 24, 28)
        }
        plate.addView(
            TextView(this).apply {
                text = Tokens.moneyLtr(detail.total)
                textSize = Tokens.heroNumber
                setTypeface(Fonts.weight(this@InvoiceActivity, Fonts.BLACK))
                setTextColor(Tokens.creamNumber)
                gravity = Gravity.CENTER
            }
        )
        plate.addView(
            TextView(this).apply {
                text = if (detail.type == "sale_return" || detail.type == "purchase_return") "إجمالي المرتجع" else "إجمالي الفاتورة"
                textSize = Tokens.caption
                setTypeface(Fonts.weight(this@InvoiceActivity, Fonts.BOLD))
                setTextColor(Tokens.creamLabel)
                gravity = Gravity.CENTER
            }
        )
        hero.addView(plate)
        col.addView(hero, LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT,
        ).apply { setMargins(0, 12, 0, 12) })

        col.addView(line("النوع: " + typeLabel(detail.type)))
        // **الفاتورة اللي اتولدت من طلبية أو عرض سعر بتقول منين**، والمستند بيتفتح منها —
        // والاتنين بيتفتحوا من بعض (قرار مينا ١ يناير ٢٠٢٧).
        val origin = try {
            AndroidDb.get(this).let { DocStore(it.sql, it) }.byInvoice(detail.id)
        } catch (e: Throwable) {
            null
        }
        if (origin != null) {
            val fromRow = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
            }
            fromRow.addView(
                line("من: " + origin.kind.label + " " + Tokens.ltr(origin.number)),
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f),
            )
            fromRow.addView(Tokens.action(this, "افتح").apply {
                setOnClickListener {
                    startActivity(
                        android.content.Intent(this@InvoiceActivity, DocumentActivity::class.java)
                            .putExtra("id", origin.id)
                    )
                }
            })
            col.addView(fromRow)
        }
        col.addView(line("الطرف: ${detail.partyName}"))
        col.addView(line("التاريخ: ${dateText(detail.createdAt)}"))
        if (!detail.kept) {
            col.addView(warn("دي نسخة مكررة من نفس المستند — مش محسوبة في الرصيد"))
        }

        // **الخمسة سطور اللي على الورق، بنفس الاسم والترتيب على الشاشة** (قرار مينا ٣٠/١٢).
        col.addView(title("الحساب"))
        // **الخمسة سطور في بلاطة**: نفس أرقام الورق، بس متجمّعة في مكان واحد بدل سطور سايبة.
        val block = Tokens.card(this)
        for (l in Paper.accountLines(detail)) block.addView(row(l.label, l.value))
        col.addView(block)
        if (detail.partyBalance == null) {
            col.addView(warn(detail.partyBalanceNote ?: "الرصيد مش مقدر يتحسب"))
        } else {
            col.addView(
                small("محسوب من: رصيد افتتاحي + أثر كل مستند + كل السندات، مرة واحدة في القاعدة.")
            )
        }

        col.addView(title("الفاتورة"))
        val remaining = detail.remaining
        col.addView(
            if (remaining == null) row("الباقي على الفاتورة", "مش مقدر يتحسب")
            else row("الباقي على الفاتورة", money(remaining))
        )
        if (detail.overpaid > 0.005) {
            col.addView(row("زيادة مدفوعة", money(detail.overpaid) + Paper.overpaidNote(detail)))
        }
        if (detail.paidParts.isNotEmpty()) {
            col.addView(row("طرق الدفع", detail.paidParts.joinToString(" · ") { "${it.method} ${money(it.amount)}" }))
        }
        detail.refInvoiceId?.let { rid ->
            val num = AndroidDb.get(this).invoiceNumber(rid)
            col.addView(row("الفاتورة الأصلية", Tokens.ltr(num ?: rid)))
        }
        if (detail.refundCash != 0.0) col.addView(row("كاش رجع", money(detail.refundCash)))
        // **عمولة المندوب المتجمّدة على المستند**: رقم محفوظ وقت الحفظ، مش محسوب بنسبة النهاردة.
        if (!detail.repName.isNullOrBlank() || detail.commission != 0.0) {
            col.addView(
                row(
                    "المندوب",
                    (detail.repName ?: "—") + " · عمولة " + money(detail.commission) +
                        (if (detail.commissionRate > 0 || detail.commissionFixed > 0)
                            " (" + commissionBasis(detail) + ")" else ""),
                )
            )
        }
        if (detail.discount != 0.0) col.addView(row("الخصم", money(detail.discount)))
        if (detail.extraCharges != 0.0) col.addView(row("إضافات", money(detail.extraCharges)))
        col.addView(
            row(
                if (detail.effectSide == "supplier") "أثرها على حساب المورد" else "أثرها على حساب العميل",
                detail.effect?.let { money(it) } ?: "—",
            )
        )

        col.addView(title("البنود (${detail.lines.size})"))
        if (detail.lines.isEmpty()) {
            col.addView(warn("مفيش بنود محفوظة للفاتورة دي في الملف"))
        }
        for (l in detail.lines) {
            col.addView(line("${l.productName} · ${num(l.qty)} × ${money(l.price)}" + Paper.lineDiscountNote(l) + " = ${money(l.total)}"))
        }
        col.addView(row("مجموع البنود", money(detail.linesTotal)))
        // **إجمالي الكمية**: مجموع كميات البنود، مش مستنتج من الفلوس.
        val tq = Paper.totalQty(detail)
        if (tq > 0) col.addView(row("إجمالي الكمية", Paper.qtyText(tq)))
        // المقارنة مع **إجمالي الفاتورة** نفسه (مش مع المجموع قبل الخصم)، لأن الخصم والإضافات
        // بيخلوا الإجمالي رقم تالت. `goodsTotal` لسه بيشيل ضريبة الفواتير القديمة لو كانت موجودة،
        // فمابنطلعش فرق وهمي على فاتورة قديمة — والكلام على الشاشة مافيهوش سيرة ضريبة (اتشالت).
        if (detail.lines.isNotEmpty() && Math.abs(detail.linesTotal - detail.goodsTotal) > 0.01) {
            col.addView(
                warn(
                    "مجموع البنود ${money(detail.linesTotal)} · إجمالي الفاتورة ${money(detail.goodsTotal)}" +
                        " — فرق ${money(detail.goodsTotal - detail.linesTotal)} موجود في الملف، والإجمالي هو المعتمد"
                )
            )
        }
        // **مرتجع بزيادة عن المباع**: بيتقال على الفاتورة نفسها، بالاسم والكمية.
        try {
            val over = AndroidDb.get(this).returnsOverSold(detail.id)
            if (over.isNotEmpty()) {
                val text = over.take(5).joinToString("، ") {
                    "${it.productName} — اتباع ${Paper.qtyText(it.sold)} واترجع ${Paper.qtyText(it.returned)}"
                }
                col.addView(warn("مرتجع بزيادة عن المباع: $text" + (if (over.size > 5) "…" else "")))
            }
        } catch (ignored: Throwable) {
        }
        val notes = detail.notes
        if (!notes.isNullOrBlank()) {
            col.addView(title("ملاحظات"))
            col.addView(line(notes))
        }
        detail.footerNote?.takeIf { it.isNotBlank() }?.let {
            col.addView(title("ملاحظة أسفل الفاتورة"))
            col.addView(line(it))
        }

        val actions = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, 18, 0, 0) }
        val share = Tokens.action(this, "مشاركة")
        share.setOnClickListener { shareInvoice(detail) }
        // **دوسة الطباعة بتروح للطابعة على طول** — من غير شاشة طباعة أندرويد (زي البرنامج القديم).
        val print = Tokens.action(this, "طباعة", primary = true)
        print.setOnClickListener { printThermal(detail) }
        // **مشاركة PDF**: نفس الورقة اللي بتتطبع، كملف يتبعت على واتساب أو بريد.
        val pdf = Tokens.action(this, "مشاركة PDF")
        pdf.setOnClickListener {
            PdfShare.share(
                this,
                // **القالب من `PaperSettings.ctx`**: نفس ورقة «ورقة A4» بالحرف — اللوجو والعنوان
                // وترتيب السطور اللي المستخدم ظبطهم.
                Paper.printHtml(detail, PaperSettings.ctx(this)),
                "فاتورة-" + detail.number,
            )
        }
        val a4 = Tokens.action(this, "ورقة A4")
        a4.setOnClickListener { printInvoice(detail) }
        actions.addView(share); actions.addView(print); actions.addView(a4)
        col.addView(actions)
        // **صف تاني**: دفع ونسخ — الصف الأول مليان، والزرار الخامس بيتداس غلط.
        val actions2 = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, 8, 0, 0) }
        val pay = Tokens.action(this, "دفع")
        pay.setOnClickListener {
            // سند جديد مربوط بالفاتورة: الطرف والاتجاه من الفاتورة، والمبلغ بيكتبه المستخدم.
            startActivity(
                android.content.Intent(this, VoucherActivity::class.java).apply {
                    putExtra("party", detail.partyId)
                    putExtra("partyName", detail.partyName)
                    putExtra("partyType", if (detail.effectSide == "supplier") "supplier" else "customer")
                    putExtra("direction", if (detail.effectSide == "supplier") "out" else "in")
                    putExtra("invoice", detail.id)
                }
            )
        }
        val copy = Tokens.action(this, "نسخ الفاتورة")
        copy.setOnClickListener {
            if (!StoreInfo.canEditInvoice(this@InvoiceActivity)) {
                Tokens.dialog(this@InvoiceActivity)
                    .setMessage(StoreInfo.refusalFor(this@InvoiceActivity, DocAction.INVOICE_COPY))
                    .setPositiveButton("تمام", null).show()
                return@setOnClickListener
            }
            startActivity(
                android.content.Intent(this, NewInvoiceActivity::class.java).putExtra("copy", detail.id)
            )
        }
        actions2.addView(pay)
        if (mayEdit) actions2.addView(copy)
        col.addView(actions2)

        ActivityLogView.build(this, detail.id)?.let { col.addView(it) }
    }


    private fun shareInvoice(detail: BackupStore.InvoiceDetail) {
        val text = Paper.shareText(detail, PaperSettings.ctx(this))
        val intent = android.content.Intent(android.content.Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(android.content.Intent.EXTRA_TEXT, text)
        }
        startActivity(android.content.Intent.createChooser(intent, "مشاركة الفاتورة"))
    }

    /**
     * **ورقة A4**: شاشة طباعة الموبايل (زي دلوقتي) أو طابعة A4 متسجلة في بروفايل الطباعة —
     * الورقة نفسها، والأرقام من `Paper` واحدة.
     */
    private fun printInvoice(detail: BackupStore.InvoiceDetail) {
        val html = Paper.printHtml(detail, PaperSettings.ctx(this))
        SheetAction.print(this, html, "invoice-" + detail.number)
    }

    /**
     * **الإيصال على طابعة المندوب**: ESC/POS مباشرة على البلوتوث (أو الشبكة أو USB) — نفس
     * الخمسة سطور اللي على الشاشة، والعربي بيطلع صورة عشان يوصل كامل على أي طابعة.
     */
    private fun printThermal(detail: BackupStore.InvoiceDetail) {
        val config = PrinterStore.config(this)
        PrintAction.print(
            this,
            Receipts.invoice(detail, StoreInfo.name(this), StoreInfo.phone(this), config.logo),
        )
    }

    /** أساس العمولة كما اتسجّل على المستند: نسبة، مبلغ ثابت، أو الاتنين. */
    private fun commissionBasis(d: BackupStore.InvoiceDetail): String {
        val parts = ArrayList<String>()
        if (d.commissionRate > 0) parts.add("نسبة " + num(d.commissionRate) + "٪")
        if (d.commissionFixed > 0) parts.add("ثابت " + money(d.commissionFixed))
        return parts.joinToString(" + ")
    }

    private fun typeLabel(t: String): String = when (t) {
        "cash_sale" -> "بيع نقدي"
        "credit_sale" -> "بيع آجل"
        "purchase" -> "مشتريات"
        "sale_return" -> "مرتجع بيع"
        "purchase_return" -> "مرتجع شراء"
        else -> t
    }

    private fun num(v: Double): String =
        if (v == Math.floor(v)) v.toLong().toString() else String.format(java.util.Locale.US, "%.2f", v)

    private fun money(v: Double): String = Tokens.money(v)

    private fun title(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 20f
        setTypeface(typeface, Typeface.BOLD)
        setPadding(0, 22, 0, 8)
    }

    private fun line(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 17f
        setTextColor(Tokens.barBg)
        setPadding(0, 6, 0, 6)
    }

    private fun row(label: String, value: String): TextView = TextView(this).apply {
        text = "$label:  $value"
        textSize = 17f
        setTextColor(Tokens.textPrimary)
        setPadding(0, 6, 0, 6)
        gravity = Gravity.START
    }

    private fun warn(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 15f
        setTextColor(Tokens.negative)
        setPadding(0, 6, 0, 6)
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 13f
        setTextColor(Tokens.textMuted)
        setPadding(0, 10, 0, 4)
    }
}
