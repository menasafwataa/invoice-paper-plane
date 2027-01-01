package com.almandoub.nativeapp

import android.app.AlertDialog
import android.graphics.Typeface
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.time.LocalDate
import java.time.ZoneId

/**
 * **طلبية جديدة أو عرض سعر جديد (وتعديلهم)**.
 *
 * الشكل هو **شكل شاشة الفاتورة بالحرف** (قرار مينا): نفس سطور الطرف والأصناف والكمية والسعر،
 * والخلفية بس هي اللي بتختلف — **خضراء للطلبية**، سماوية لعرض السعر. مفيش نقدي/آجل هنا:
 * المستند مش بيع، والدفع بيتقرر على الفاتورة اللي بتتولد منه.
 *
 * والحساب كله في `DocStore` — الشاشة مش بتحسب أي رقم، زي شاشة الفاتورة بالظبط.
 */
class NewDocumentActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var docs: DocStore
    private lateinit var kind: DocKind
    private var docId: String? = null

    private lateinit var partyName: EditText
    private lateinit var notes: EditText
    private lateinit var linesBox: LinearLayout
    private lateinit var totalView: TextView
    private lateinit var deliveryView: TextView
    private var deliveryDate: String? = null
    private var partyId: String? = null
    private var supplierSide = false
    private var saving = false
    private val newId = java.util.UUID.randomUUID().toString()

    private val numberFields = LinkedHashMap<String, EditText>()

    /**
     * **ضريبة محفوظة على عرض سعر قديم**: بتفضل زي ما هي وقت التعديل — الشاشة ما بتعرضهاش
     * وما بتغيّرهاش، بس الحفظ ما بيرميهاش فإجمالي المستند القديم ما يتغيّرش.
     */
    private var legacyTax: Double = 0.0

    private class Row(
        val productId: String?,
        val name: String,
        var unit: String?,
        var factor: Double,
        val qty: EditText,
        val price: EditText,
        val unitBtn: TextView?,
        val big: BackupStore.BigUnit?,
    )

    private val rows = ArrayList<Row>()

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        kind = DocKind.of(intent.getStringExtra("kind"))
        docId = intent.getStringExtra("id")
        try {
            db = AndroidDb.get(this)
            docs = DocStore(db.sql, db)
            buildUi()
            docId?.let { load(it) }
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun accent() = if (kind == DocKind.ORDER) Tokens.docOrder else Tokens.docQuote
    private fun accentDark() = if (kind == DocKind.ORDER) Tokens.docOrderDark else Tokens.docQuoteDark

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(16), dp(16), dp(16))
            // **خلفية النوع**: الطلبية خضراء والعرض سماوي — نفس شاشة الفاتورة، اللون بس مختلف.
            setBackgroundColor(if (kind == DocKind.ORDER) Tokens.docOrderBg else Tokens.docQuoteBg)
        }
        root.addView(TextView(this).apply {
            text = when {
                docId != null -> "تعديل " + kind.label
                else -> kind.label + " جديدة"
            }
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setTypeface(Fonts.weight(this@NewDocumentActivity, Fonts.BOLD))
            setPadding(0, 0, 0, dp(6))
        })
        root.addView(TextView(this).apply {
            text = "مش فاتورة — المخزون والحساب ما بيتحركوش غير لما تتحوّل لفاتورة"
            textSize = Tokens.caption
            setTextColor(Tokens.textMuted)
            setPadding(0, 0, 0, dp(8))
        })

        // الطرف: عميل دايمًا للطلبية، ولعرض السعر ممكن يكون مورد كمان.
        if (kind == DocKind.QUOTE) {
            val sideRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            sideRow.addView(Tokens.chip(this, "عميل", tappable = true).apply {
                setOnClickListener { supplierSide = false; paintSides() }
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { marginEnd = dp(6) })
            sideRow.addView(Tokens.chip(this, "مورد", tappable = true).apply {
                setOnClickListener { supplierSide = true; paintSides() }
            })
            root.addView(sideRow)
        }

        val partyRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        partyName = Tokens.field(this).apply { hint = "اسم العميل أو المورد"; textSize = 14f }
        partyRow.addView(partyName, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        partyRow.addView(Tokens.action(this, "اختر").apply {
            text = "اختر"
            setOnClickListener { pickParty() }
        })
        root.addView(partyRow)

        // الأصناف
        root.addView(TextView(this).apply { text = "الأصناف"; textSize = 16f; setPadding(0, dp(8), 0, dp(4)) })
        val head = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        fun headCell(text: String, width: Int, weight: Float = 0f, gravity: Int = Gravity.CENTER) {
            head.addView(TextView(this).apply {
                this.text = text
                textSize = 11f
                setTextColor(Tokens.textFaint)
                this.gravity = gravity
            }, LinearLayout.LayoutParams(if (weight > 0f) 0 else dp(width), ViewGroup.LayoutParams.WRAP_CONTENT, weight))
        }
        headCell("الصنف", 0, 1.6f, Gravity.END)
        headCell("الكمية", 56)
        headCell("السعر", 80)
        headCell("الوحدة", 64)
        headCell("حذف", 48)
        root.addView(head)
        linesBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(linesBox)
        root.addView(Tokens.action(this, "أضف صنف").apply { setOnClickListener { pickProduct() } })

        totalView = TextView(this).apply { textSize = 16f; setTextColor(Tokens.textPrimary); setPadding(0, dp(8), 0, dp(8)) }
        root.addView(totalView)

        // **الخصم والإضافات لعرض السعر** (زي الويب): بيتم نقلهم للفاتورة زي ما هما وقت التحويل.
        // الضريبة مش موجودة (قرار مينا ١٩ ديسمبر ٢٠٢٦) — مفيش خانة ولا سطر.
        if (kind == DocKind.QUOTE) {
            numberFields["الخصم"] = numberField(root, "الخصم")
            numberFields["إضافات"] = numberField(root, "إضافات")
        }

        // تاريخ التسليم للطلبية
        if (kind == DocKind.ORDER) {
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
            deliveryView = TextView(this).apply {
                text = "التسليم: —"
                textSize = 14f
                setTextColor(Tokens.textPrimary)
            }
            row.addView(deliveryView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(Tokens.action(this, "اختار يوم").apply {
                setOnClickListener { pickDate(deliveryDate) { deliveryDate = it; paintDelivery() } }
            })
            root.addView(row)
        }

        notes = Tokens.field(this).apply { hint = "ملاحظات"; textSize = 14f }
        root.addView(notes)

        root.addView(Tokens.action(this, "احفظ", primary = true).apply { setOnClickListener { save() } })

        setContentView(ScrollView(this).apply { addView(root) })
        paintSides()
        recalc()
    }

    private fun paintSides() {
        // الشيب المختار بيتلوّن — والاختيار بيغيّر مصدر سعر البند (قايمة العميل مش قايمة المورد).
        // الشيبين هنا مش أزرار حفظ، فإعادة رسمهم بسيطة: بنغيّر النص والنوع.
        // (لو الاتنين نفس الشكل، المستخدم ما يعرفش هو واقف فين.)
        if (kind != DocKind.QUOTE) return
        val row = (partyName.parent as? LinearLayout)?.parent as? LinearLayout ?: return
        val sides = (row.getChildAt(0) as? LinearLayout) ?: return
        for (i in 0 until sides.childCount) {
            val v = sides.getChildAt(i) as? TextView ?: continue
            val mine = (i == 1) == supplierSide
            v.setTextColor(if (mine) accentDark() else Tokens.textSecondary)
            v.setTypeface(v.typeface, if (mine) Typeface.BOLD else Typeface.NORMAL)
        }
    }

    private fun paintDelivery() {
        deliveryView.text = "التسليم: " + (deliveryDate?.let { dateText(it) } ?: "—")
    }

    private fun numberField(parent: LinearLayout, label: String): EditText {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        row.addView(TextView(this).apply { text = label; textSize = 14f; setPadding(0, 0, dp(8), 0) })
        val e = Tokens.field(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            textSize = 14f
            setText("0")
            addTextChangedListener(simpleWatcher())
        }
        row.addView(e, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        parent.addView(row)
        return e
    }

    private fun simpleWatcher() = object : android.text.TextWatcher {
        override fun afterTextChanged(s: android.text.Editable?) = recalc()
        override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
    }

    private fun num(e: EditText?): Double = e?.let { Tokens.parseNumber(it.text) } ?: 0.0

    private fun extras(): List<DocStore.Extra> =
        if (kind != DocKind.QUOTE) emptyList()
        else listOf("إضافات").mapNotNull { name ->
            val v = num(numberFields[name])
            if (v == 0.0) null else DocStore.Extra(name, v)
        } + (if (legacyTax != 0.0) listOf(DocStore.Extra("ضريبة", legacyTax)) else emptyList())

    private fun draft(): DocStore.Draft = DocStore.Draft(
        kind = kind,
        partyId = partyId,
        partyName = partyName.text.toString().trim(),
        lines = rows.map {
            DocStore.Line(
                productId = it.productId,
                productName = it.name,
                unit = it.unit,
                qty = num(it.qty),
                price = num(it.price),
                unitFactor = it.factor,
            )
        },
        discount = if (kind == DocKind.QUOTE) num(numberFields["الخصم"]) else 0.0,
        extras = extras(),
        deliveryDate = if (kind == DocKind.ORDER) deliveryDate else null,
        notes = notes.text.toString().trim().ifEmpty { null },
    )

    private fun recalc() {
        val d = draft()
        totalView.text = "الإجمالي: ${Paper.money(d.total)}  ·  البنود: ${d.lines.size}"
    }

    private fun addRow(productId: String?, name: String, unit: String?, price: Double, factor: Double = 1.0, qty: Double = 1.0) {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
        }
        val nameView = TextView(this).apply {
            text = name
            textSize = 13f
            setTextColor(Tokens.textPrimary)
            maxLines = 2
        }
        row.addView(nameView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.6f))
        val qty = Tokens.field(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(if (qty == Math.floor(qty)) qty.toLong().toString() else qty.toString())
            hint = "كمية"
            textSize = 13f
            gravity = Gravity.CENTER
            addTextChangedListener(simpleWatcher())
        }
        row.addView(qty, LinearLayout.LayoutParams(dp(56), ViewGroup.LayoutParams.WRAP_CONTENT))
        val priceView = Tokens.field(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(if (price == 0.0) "" else Paper.money(price))
            hint = "سعر"
            textSize = 13f
            gravity = Gravity.CENTER
            addTextChangedListener(simpleWatcher())
        }
        row.addView(priceView, LinearLayout.LayoutParams(dp(80), ViewGroup.LayoutParams.WRAP_CONTENT))
        val del = Tokens.action(this, "✕").apply {
            textSize = 11f
            minHeight = 0
            minimumHeight = 0
            setPadding(0, dp(4), 0, dp(4))
        }
        row.addView(del, LinearLayout.LayoutParams(dp(48), ViewGroup.LayoutParams.WRAP_CONTENT))

        // **الوحدة الكبيرة** (كرتونة بدل قطعة): نفس معادلة الفاتورة بالحرف.
        val big = productId?.let { db.bigUnit(it) }
        var holder: Row? = null
        val unitBtn: TextView? = if (big != null) Tokens.chip(this, unit ?: "وحدة", tappable = true).apply {
            setOnClickListener {
                val r = holder ?: return@setOnClickListener
                val useBig = r.factor <= 1.0
                r.factor = if (useBig) big.factor else 1.0
                r.unit = if (useBig) big.name else unit
                text = r.unit ?: "وحدة"
                r.productId?.let { pid ->
                    db.lineStartPrice(partyId, pid, r.factor)?.let { p -> r.price.setText(Paper.money(p)) }
                }
                recalc()
            }
        } else null
        if (unitBtn != null) row.addView(unitBtn, LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT))
        else row.addView(Tokens.chip(this, unit ?: "قطعة"), LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT))

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(4), dp(2), dp(4), dp(2))
            addView(row)
        }
        Tokens.cardify(card)
        linesBox.addView(card)
        val r = Row(productId, name, unit, factor, qty, priceView, unitBtn, big)
        holder = r
        rows.add(r)
        del.setOnClickListener {
            linesBox.removeView(card)
            rows.removeAll { it.qty === qty }
            recalc()
        }
        recalc()
    }

    /** اختيار طرف: بحث بالاسم، والقايمة بتتحدّث مع الكتابة. */
    private fun pickParty() {
        val partyKind = if (supplierSide) "supplier" else "customer"
        val input = Tokens.field(this).apply { hint = "ابحث بالاسم"; setText(partyName.text) }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        fun fill(q: String?) {
            list.removeAllViews()
            for (p in db.partiesPage(0, 20, partyKind, q)) {
                list.addView(Tokens.action(this, "").apply {
                    text = p.name + " — " + Paper.money(p.balance)
                    textSize = 13f
                    setOnClickListener {
                        partyId = p.id
                        partyName.setText(p.name)
                        (scroll.parent as? android.app.Dialog)?.dismiss()
                    }
                })
            }
        }
        input.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) = fill(s?.toString())
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        fill(input.text.toString())
        Tokens.dialog(this).setTitle("اختر الطرف").setView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(input)
            addView(scroll)
        }).setNegativeButton("إلغاء", null).show()
    }

    /** اختيار صنف بسعره — نفس مصدر سعر الفاتورة (قايمة العميل ← آخر سعر ← سعر الصنف). */
    private fun pickProduct() {
        val input = Tokens.field(this).apply { hint = "ابحث باسم الصنف أو الكود" }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        fun fill(q: String?) {
            list.removeAllViews()
            for (p in db.itemsPage(0, 15, q)) {
                list.addView(Tokens.action(this, "").apply {
                    text = p.name + " — متاح " + Paper.money(p.onHand)
                    textSize = 13f
                    setOnClickListener {
                        val price = if (supplierSide) db.salePrice(p.id) else (db.suggestedPrice(partyId, p.id) ?: db.salePrice(p.id))
                        addRow(p.id, p.name, p.unit, price)
                        (scroll.parent as? android.app.Dialog)?.dismiss()
                    }
                })
            }
        }
        input.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) = fill(s?.toString())
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        fill(null)
        Tokens.dialog(this).setTitle("أضف صنف").setView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(input)
            addView(scroll)
        }).setNegativeButton("إلغاء", null).show()
    }

    /** منتقي يوم بلغة البرنامج: التاريخ بيتخزن ISO وبيتعرض بصيغته. */
    private fun pickDate(initial: String?, onPick: (String) -> Unit) {
        val iso = try {
            if (initial.isNullOrBlank()) LocalDate.now(ZoneId.of("Africa/Cairo")) else LocalDate.parse(initial)
        } catch (e: Throwable) {
            LocalDate.now(ZoneId.of("Africa/Cairo"))
        }
        val dlg = android.app.DatePickerDialog(
            Tokens.dialogContext(this),
            { _, y, m, d -> onPick(LocalDate.of(y, m + 1, d).toString()) },
            iso.year, iso.monthValue - 1, iso.dayOfMonth,
        )
        dlg.setTitle("يوم التسليم")
        dlg.show()
    }

    private fun load(id: String) {
        val d = docs.get(id) ?: return
        partyId = d.partyId
        partyName.setText(d.partyName)
        notes.setText(d.notes ?: "")
        deliveryDate = d.deliveryDate
        if (kind == DocKind.ORDER) paintDelivery()
        numberFields["الخصم"]?.setText(Tokens.editNumber(d.discount))
        numberFields["إضافات"]?.setText(Tokens.editNumber(d.extras.firstOrNull { it.name == "إضافات" }?.amount ?: 0.0))
        // **عرض سعر قديم فيه سطر اسمه «ضريبة»**: السطر بيفضل على المستند زي ما هو (مفيش خانة
        // تعرضه أو تغيّره)، وإجماليه ما بيتغيّرش عند التعديل. مفيش مستند جديد بيطلع بضريبة.
        legacyTax = d.extras.firstOrNull { ReturnShares.isTaxLine(it.name) }?.amount ?: 0.0
        for (l in d.lines) addRow(l.productId, l.productName, l.unit, l.price, l.unitFactor, l.qty)
        recalc()
    }

    /** للاختبار: نفس المسار اللي الشاشة بتحفظ بيه، من غير لمس الواجهة. */
    internal fun draftForTest(): DocStore.Draft = draft()

    private fun save() {
        val d = draft()
        if (d.lines.isEmpty()) {
            Tokens.dialog(this).setMessage("المستند مالهوش أصناف").setPositiveButton("تمام", null).show()
            return
        }
        if (d.partyName.isEmpty()) {
            Tokens.dialog(this).setMessage("اكتب اسم الطرف أو اختاره من القايمة").setPositiveButton("تمام", null).show()
            return
        }
        val id = docId
        val message = if (id == null) {
            "هتتحفظ ${kind.label} جديدة بإجمالي ${Paper.money(d.total)}"
        } else {
            "هتتحفظ بإجمالي ${Paper.money(d.total)}"
        }
        Tokens.dialog(this)
            .setMessage(message)
            .setNegativeButton("رجوع", null)
            .setPositiveButton("احفظ") { dialog, _ ->
                if (saving) return@setPositiveButton
                saving = true
                (dialog as? AlertDialog)?.getButton(AlertDialog.BUTTON_POSITIVE)?.isEnabled = false
                val progress = android.app.ProgressDialog.show(this, "", "بيحفظ…", true, false)
                Thread {
                    val error = try {
                        if (id == null) docs.save(d, newId) else docs.update(id, d)
                        null
                    } catch (e: Throwable) {
                        e
                    }
                    runOnUiThread {
                        progress.dismiss()
                        if (error == null) {
                            finish()
                        } else {
                            saving = false
                            Tokens.dialog(this)
                                .setMessage("ماحفظتش: ${error.message}")
                                .setPositiveButton("تمام", null)
                                .show()
                        }
                    }
                }.start()
            }
            .show()
    }
}
