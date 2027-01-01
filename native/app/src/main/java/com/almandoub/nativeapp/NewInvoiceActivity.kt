package com.almandoub.nativeapp

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **فاتورة جديدة أو تعديل فاتورة**. الشاشة بتجمع، والحساب كله في `BackupStore` — الشاشة مش بتحسب
 * أي رقم بنفسها (لا إجمالي ولا رصيد)، عشان ما يبقاش في البرنامج رقمين لنفس الحاجة.
 */
class NewInvoiceActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private var invoiceId: String? = null
    private var type = "credit_sale"

    private lateinit var partyName: EditText
    private lateinit var discount: EditText
    private lateinit var extra: EditText
    private lateinit var paid: EditText
    private lateinit var notes: EditText
    private lateinit var linesBox: LinearLayout
    private lateinit var totalView: TextView
    private lateinit var typeRow: LinearLayout
    private var partyId: String? = null
    /** **المندوب على الفاتورة** — نسبته ومبلغه الثابت بيتجمّدوا مع المستند وقت الحفظ. */
    private var repId: String? = null
    private var repName: String? = null
    private var repRate = 0.0
    private var repFixed = 0.0
    private lateinit var repView: TextView
    /** إجمالي الفاتورة المخزّن لما بنفتح للتعديل — البنود ممكن ما تساويش الرقم اللي اتحاسب عليه. */
    private var storedTotal: Double? = null
    /** هل المستخدم لمس البنود؟ لو لأ، الإجمالي المخزّن بيتحفظ زي ما هو. */
    private var linesDirty = false
    private lateinit var diffView: TextView
    private lateinit var refund: EditText
    private var refundRow: LinearLayout? = null
    private lateinit var refView: TextView
    private var refInvoiceId: String? = null
    /** معرّف الفاتورة الجديدة بيتولّد مرة واحدة — دوسة مكررة على «احفظ» ما تعملش فاتورتين. */
    private val newId = java.util.UUID.randomUUID().toString()
    private var saving = false
    /** المستخدم كتب في خانة المدفوع بنفسه؟ (صفر مكتوب ≠ خانة ما اتلمستش). */
    private var paidTouched = false
    private var extraRaw: String? = null
    /** مبلغ الإضافات وقت الفتح — لو المستخدم غيّره، أسماء السطور القديمة ما تفضلش معلّقة برقم قديم. */
    private var loadedExtra: Double? = null
    /** **نسبة الضريبة اللي الفاتورة دي بتتحسب بيها**: إعداد الشركة لجديدة، والمحفوظة على المستند لغيره. */
    private var taxRate = 0.0
    /** ضريبة المستند المحفوظة — بتفضل زي ما هي لو البنود ما اتلمستش. */
    private var storedTax: Double? = null
    private val partFields = LinkedHashMap<String, EditText>()

    private class Row(
        val productId: String?,
        val name: String,
        var unit: String?,
        var factor: Double,
        val qty: EditText,
        val price: EditText,
        val unitBtn: TextView?,
        /** مستويات الوحدة المتاحة للصنف من الأصغر للأكبر (حبة/باكت/شدة/كرتونة). */
        val levels: List<BackupStore.ProductUnit>,
        /** التكلفة المثبتة على السطر — بتتحفظ مع البند، مش بتتحسب من سعر النهاردة. */
        var unitCost: Double? = null,
        /** تكلفة القطعة الواحدة — تكلفة السطر = دي × معامل الوحدة. */
        val costPerPiece: Double? = null,
        /** سطر التكلفة تحت السطر — بيتحدّث لما الوحدة تتغيّر. */
        val hint: TextView? = null,
        /** تاريخ صلاحية البند — على الشراء بس، وفاضي معناه «مالوش تاريخ». */
        var expiry: String? = null,
        val expiryChip: TextView? = null,
        val expiryRow: LinearLayout? = null,
    )

    private val rows = ArrayList<Row>()

    /** سطر «المتاح» لكل صنف في الفاتورة — بيتحدّث لما الشاشة تتفتح، مش مع كل دوسة. */
    private val availViews = HashMap<String, android.widget.TextView>()

    /**
     * تحديث «المتاح» لكل سطور الفاتورة من القاعدة دلوقتي. بيتنادى مرة عند فتح الشاشة،
     * مش مع كل حرف — عشان الكتابة تفضل سريعة.
     */
    private fun refreshAvailable() {
        if (availViews.isEmpty()) return
        try {
            for ((pid, view) in availViews) {
                val row = rows.firstOrNull { it.productId == pid } ?: continue
                val fresh = db.itemDetail(pid) ?: continue
                val u = row.unit?.takeIf { it.isNotBlank() } ?: "قطعة"
                view.text = "المتاح: " + Paper.qtyText(fresh.onHand) + " " + u
                view.setTextColor(if (fresh.onHand <= 0.0) Tokens.textMuted else Tokens.textSecondary)
            }
        } catch (ignored: Throwable) {
        }
    }

    /**
     * **«المتاح: ٤٨ حبة»** — الرصيد المعروض (المخزّن + حركة المستندات) مش خانة مخزّنة،
     * وبالوحدة الصغرى. الصفر بلون هادي مش أحمر.
     */
    private fun availableLine(onHand: Double, unit: String?): android.widget.TextView {
        val u = unit?.takeIf { it.isNotBlank() } ?: "قطعة"
        val zero = onHand <= 0.0
        return android.widget.TextView(this).apply {
            text = "المتاح: " + Paper.qtyText(onHand) + " " + u
            textSize = Tokens.small
            setTextColor(if (zero) Tokens.textMuted else Tokens.textSecondary)
        }
    }

    private val types = listOf(
        "credit_sale" to "بيع آجل",
        "cash_sale" to "بيع نقدي",
        "sale_return" to "مرتجع بيع",
        "purchase" to "مشتريات",
        "purchase_return" to "مرتجع شراء",
    )

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        db = AndroidDb.get(this)
        invoiceId = intent.getStringExtra("id")
        // **النسبة من إعداد الشركة** — مفيش ١٤ محفورة في الكود، والافتراضي صفر (مطفية).
        taxRate = db.taxRate()
        try {
            buildUi()
            invoiceId?.let { load(it) }
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(16), dp(16), dp(16))
        }
        val title = TextView(this).apply {
            text = if (invoiceId == null) "فاتورة جديدة" else "تعديل فاتورة"
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setPadding(0, 0, 0, dp(8))
        }
        root.addView(title)

        // النوع
        typeRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for ((key, label) in types) {
            // **زر نوع من الثيم**: المختار تيل أساسي، والباقي ورقي بحد — مش أزرار أندرويد الرمادية.
            val b = Tokens.action(this, label, primary = key == type).apply {
                textSize = 11f
                setOnClickListener {
                    type = key
                    paintTypes()
                }
            }
            typeRow.addView(b, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(2), 0, dp(2), 0) })
        }
        root.addView(typeRow)

        // الطرف
        val partyRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        partyName = Tokens.field(this).apply { hint = "اسم العميل أو المورد"; textSize = 14f }
        partyRow.addView(partyName, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        partyRow.addView(Tokens.action(this, "اختر").apply {
            text = "اختر"
            setOnClickListener { pickParty() }
        })
        root.addView(partyRow)

        // **المندوب** (اختياري): بيتحدد على الفاتورة، وعمولته بتتحسب وتتجمّد وقت الحفظ.
        val repRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        repView = TextView(this).apply { text = "المندوب: —"; textSize = 14f; setTextColor(Tokens.textBody) }
        repRow.addView(repView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        repRow.addView(Tokens.action(this, "").apply {
            text = "المندوب"
            setOnClickListener { pickRep() }
        })
        root.addView(repRow)

        // الأصناف — **بعناوين أعمدة**: من غيرها الرقمين (كمية وسعر) بيبانوا رقمين بلا اسم،
        // ومينا قال «الكمية مش ظاهرة» وهو بيبص على ٥٫٠ | ٥٠٫٠ جانب بعض.
        root.addView(TextView(this).apply { text = "الأصناف"; textSize = 16f; setPadding(0, dp(8), 0, dp(4)) })
        val head = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        head.addView(TextView(this).apply {
            text = "الصنف"; textSize = 11f; setTextColor(Tokens.textFaint); gravity = android.view.Gravity.END
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.6f))
        head.addView(TextView(this).apply {
            text = "الكمية"; textSize = 11f; setTextColor(Tokens.textFaint); gravity = android.view.Gravity.CENTER
        }, LinearLayout.LayoutParams(dp(56), ViewGroup.LayoutParams.WRAP_CONTENT))
        head.addView(TextView(this).apply {
            text = "السعر"; textSize = 11f; setTextColor(Tokens.textFaint); gravity = android.view.Gravity.CENTER
        }, LinearLayout.LayoutParams(dp(80), ViewGroup.LayoutParams.WRAP_CONTENT))
        head.addView(TextView(this), LinearLayout.LayoutParams(dp(48), ViewGroup.LayoutParams.WRAP_CONTENT))
        head.addView(TextView(this).apply {
            text = "الوحدة"; textSize = 11f; setTextColor(Tokens.textFaint); gravity = android.view.Gravity.CENTER
        }, LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT))
        head.addView(TextView(this).apply {
            text = "حذف"; textSize = 11f; setTextColor(Tokens.textFaint); gravity = android.view.Gravity.CENTER
        }, LinearLayout.LayoutParams(dp(48), ViewGroup.LayoutParams.WRAP_CONTENT))
        root.addView(head)
        linesBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(linesBox)
        // **المسح جوّه خانة البحث**: الأيقونة في الخانة نفسها (شوف `pickProduct`)،
        // مفيش زرار مسح لوحده جنبها.
        root.addView(Tokens.action(this, "أضف صنف").apply {
            setOnClickListener { pickProduct() }
        })

        totalView = TextView(this).apply { textSize = 16f; setTextColor(Tokens.textPrimary); setPadding(0, dp(8), 0, dp(8)) }
        root.addView(totalView)
        // **الفرق بين المخزّن ومجموع البنود بيتقال قبل أي لمسة** (قرار مينا ٣١/١٢).
        diffView = TextView(this).apply { textSize = 12f; setTextColor(Tokens.accent); visibility = View.GONE }
        root.addView(diffView)

        // الأرقام
        discount = numberField(root, "الخصم")
        extra = numberField(root, "إضافات")
        paid = numberField(root, "المدفوع") { paidTouched = true }

        // **طرق الدفع**: أكتر من طريقة في نفس الفاتورة، والمجموع هو المدفوع.
        root.addView(TextView(this).apply { text = "طرق الدفع"; textSize = 16f; setPadding(0, dp(8), 0, dp(4)) })
        for (m in listOf("نقدي", "إنستاباي", "محفظة", "تحويل", "شيك")) {
            partFields[m] = numberField(root, m) { paidTouched = true }
        }

        // **كاش رجع** (للمرتجع بس). تغييره بيحرّك الفلوس فعلًا: رصيد الطرف بيتظبط بالفرق،
        // والكاش بيتخصم من المحصّل، والمستند بيبان في الكشف سطرين (المستند + ردّ كاش).
        refund = numberField(root, "كاش رجع للعميل")
        refundRow = (refund.parent as LinearLayout)
        val refundNote = TextView(this).apply {
            text = "لو غيّرت الكاش هنا، رصيد العميل بيتحرك بالفرق والكاش بيتخصم من المحصّل — مش مجرد رقم على الورقة."
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(8, 0, 8, 8)
        }
        refundRow?.addView(refundNote)

        // **الفاتورة الأصلية للمرتجع**
        val refRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        refView = TextView(this).apply { text = "الفاتورة الأصلية: —"; textSize = 14f }
        refRow.addView(refView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        refRow.addView(Tokens.action(this, "").apply {
            text = "اختر"
            setOnClickListener { pickRefInvoice() }
        })
        root.addView(refRow)
        notes = Tokens.field(this).apply { hint = "ملاحظات"; textSize = 14f }
        root.addView(notes)

        root.addView(Tokens.action(this, "احفظ", primary = true).apply {
            setOnClickListener { save() }
        })

        setContentView(ScrollView(this).apply { addView(root) })
        paintTypes()
        recalc()
        // **«المتاح» من القاعدة دلوقتي** — مرة عند الفتح، مش مع كل حرف.
        refreshAvailable()
    }

    private fun numberField(parent: LinearLayout, label: String, onEdit: (() -> Unit)? = null): EditText {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        row.addView(TextView(this).apply { text = label; textSize = 14f; setPadding(0, 0, dp(8), 0) })
        val e = Tokens.field(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            textSize = 14f
            setText("0")
            addTextChangedListener(object : android.text.TextWatcher {
                override fun afterTextChanged(s: android.text.Editable?) {
                    onEdit?.invoke()
                    recalc()
                }
                override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
                override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            })
        }
        row.addView(e, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        parent.addView(row)
        return e
    }

    /** «كاش رجع» و«الفاتورة الأصلية» بيظهروا على المرتجع بس، **وتاريخ الصلاحية على الشراء بس**. */
    private fun paintTypes() {
        val ret = isReturn(type)
        refundRow?.visibility = if (ret) View.VISIBLE else View.GONE
        (refView.parent as? View)?.visibility = if (ret) View.VISIBLE else View.GONE
        for (r in rows) paintExpiry(r)
        for (i in 0 until typeRow.childCount) {
            val key = types[i].first
            typeRow.removeViewAt(i)
            typeRow.addView(
                Tokens.action(this, types[i].second, primary = key == type).apply {
                    textSize = 11f
                    setOnClickListener {
                        type = key
                        paintTypes()
                    }
                },
                i,
                LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(2), 0, dp(2), 0) },
            )
        }
    }

    private fun paidValue(): Double =
        if (partFields.values.any { num(it) != 0.0 }) partFields.values.sumOf { num(it) } else num(paid)

    private fun isReturn(t: String) = t == "sale_return" || t == "purchase_return"

    private fun num(e: EditText): Double =
        e.text.toString().replace(",", "").replace("\u066C", "").trim().toDoubleOrNull() ?: 0.0

    /**
     * **تاريخ الصلاحية على بند الشرا**: اختياري. البند اللي من غير تاريخ بيتحفظ من غير تاريخ،
     * وما بيدخلش تقرير الصلاحيات ولا بيتأثر بأي شكل — ما بنخترعش تاريخ.
     */
    private fun pickExpiry(r: Row) {
        val zone = java.time.ZoneId.of("Africa/Cairo")
        val start = try {
            java.time.LocalDate.parse(r.expiry)
        } catch (e: Throwable) {
            java.time.LocalDate.now(zone)
        }
        val dlg = android.app.DatePickerDialog(
            Tokens.dialogContext(this),
            { _, y, m, d ->
                r.expiry = java.time.LocalDate.of(y, m + 1, d).toString()
                paintExpiry(r)
                linesDirty = true
                recalc()
            },
            start.year, start.monthValue - 1, start.dayOfMonth,
        )
        dlg.setTitle("تاريخ الصلاحية")
        dlg.show()
    }

    private fun paintExpiry(r: Row) {
        val row = r.expiryRow ?: return
        // على الشراء بس: البيع والمرتجعات مالهمش تاريخ صلاحية على البند.
        row.visibility = if (type == "purchase") View.VISIBLE else View.GONE
        r.expiryChip?.text = if (r.expiry == null) "تاريخ الصلاحية: —" else "تاريخ الصلاحية: " + Tokens.ltr(r.expiry!!)
    }

    private fun draft(): BackupStore.InvoiceDraft {
        val lines = rows.map {
            BackupStore.DraftLine(
                productId = it.productId,
                productName = it.name,
                unit = it.unit,
                qty = num(it.qty),
                price = num(it.price),
                unitFactor = it.factor,
                // **التكلفة بتروح مع البند** (قاعدة مينا: التكلفة بتتثبت وقت البيع).
                unitCost = it.unitCost,
                // التاريخ على الشراء بس — أي نوع تاني بيتحفظ من غير تاريخ.
                expiry = if (type == "purchase") it.expiry else null,
            )
        }
        return BackupStore.InvoiceDraft(
            type = type,
            partyId = partyId,
            partyName = partyName.text.toString().trim(),
            createdAt = java.time.Instant.now().toString(),
            lines = lines,
            discount = num(discount),
            extraCharges = num(extra),
            paid = if (partFields.values.any { num(it) != 0.0 }) partFields.values.sumOf { num(it) } else num(paid),
            // **بيع نقدي مدفوعه صفر ومحدش كتب حاجة = مدفوع بالكامل** (قاعدة الويب للبيانات القديمة).
            // **صفر مكتوب بإيد المستخدم ≠ خانة ما اتلمستش**: النقدي الفاضي مدفوع بالكامل،
            // والنقدي اللي فيه صفر مكتوب يعني «مادفعش» ويفضل دين.
            paymentRecorded = !(type == "cash_sale" && paidValue() == 0.0 && !paidTouched),
            notes = notes.text.toString().trim().ifEmpty { null },
            overrideTotal = storedTotal?.takeIf { !linesDirty },
            refundCash = if (isReturn(type)) num(refund) else 0.0,
            refInvoiceId = refInvoiceId,
            // أسماء سطور الإضافات بتتحفظ ما دام المبلغ زي ما هو؛ لو اتغيّر، بنسيب الأسماء (المبلغ
            // بقى مش بتاعها) بدل ما الورق يقول سطر برقم غلط.
            extraChargesRaw = if (loadedExtra != null && num(extra) != loadedExtra) null else extraRaw,
            // **الضريبة من المستند مش من الإعداد**: التعديل والمرتجع بيكملوا بنسبة المستند الأصلي.
            taxRate = taxRate,
            overrideTax = storedTax?.takeIf { !linesDirty },
            paidParts = partFields.entries
                .filter { num(it.value) != 0.0 }
                .map { BackupStore.PaidPart(it.key, Money.round2(num(it.value))) },
            repId = repId,
            repName = repName,
            commissionRate = repRate,
            commissionFixed = repFixed,
        )
    }

    private fun recalc() {
        val d = draft()
<<<<<<< HEAD
        totalView.text = "الإجمالي: ${Paper.money(d.total)}" +
            // **سطر الضريبة في شاشة الإدخال**: بيتقال قبل الحفظ، وما يظهرش خالص لو النسبة صفر.
            (if (d.tax != 0.0) "  ·  ضريبة القيمة المضافة ${Paper.money(d.tax)} (" + taxRateText(d.taxRate) + "٪)" else "") +
            "  ·  البنود: ${d.lines.size}"
=======
        val commission = d.commission
        totalView.text = "الإجمالي: ${Paper.money(d.total)}  ·  البنود: ${d.lines.size}" +
            (if (commission != 0.0) "  ·  عمولة المندوب: " + Paper.money(commission) else "")
>>>>>>> 060143d8 (Native: rep commission (frozen per document), editable paper template, item alt code)
        val stored = storedTotal
        val diff = if (stored != null) Money.round2(stored - d.computedTotal) else 0.0
        if (stored != null && Math.abs(diff) > 0.004) {
            diffView.visibility = View.VISIBLE
            diffView.text = if (!linesDirty) {
                "إجمالي الفاتورة المحفوظ ${Paper.money(stored)} · مجموع البنود + الضريبة ${Paper.money(d.computedTotal)} · الفرق ${Paper.money(diff)}" +
                    "\nهيتحفظ الإجمالي المحفوظ زي ما هو طالما البنود ما اتغيّرتش."
            } else {
                "مجموع البنود + الضريبة بقى ${Paper.money(d.computedTotal)} · الفرق اللي كان ${Paper.money(diff)} هيتشال — الإجمالي هيتحفظ ${Paper.money(d.computedTotal)}"
            }
        } else {
            diffView.visibility = View.GONE
        }
    }


    /** **حقل جوّه الكارت**: بلاطة فاتحة بحواف مدوّرة بدل الخط الافتراضي اللي تحت. */
    private fun field(e: EditText): EditText = e.apply {
        val d = resources.displayMetrics.density
        background = android.graphics.drawable.GradientDrawable().apply {
            shape = android.graphics.drawable.GradientDrawable.RECTANGLE
            cornerRadius = 10f * d
            setColor(Tokens.surfaceAlt)
            setStroke((1 * d).toInt(), Tokens.border)
        }
        setPadding((4 * d).toInt(), (4 * d).toInt(), (4 * d).toInt(), (4 * d).toInt())
        setTextColor(Tokens.textPrimary)
        minHeight = 0
        minimumHeight = 0
    }

<<<<<<< HEAD
    private fun addRow(
        productId: String?,
        name: String,
        unit: String?,
        price: Double,
        factor: Double = 1.0,
        unitCost: Double? = null,
        costNote: String? = null,
        onHand: Double? = null,
        expiry: String? = null,
    ) {
=======
    private fun addRow(productId: String?, name: String, unit: String?, price: Double, factor: Double = 1.0, code: String? = null) {
>>>>>>> 060143d8 (Native: rep commission (frozen per document), editable paper template, item alt code)
        // **السطر كارت** زي القوايم، والاسم بحبر أساسي مقروء في الشمس.
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = Gravity.CENTER_VERTICAL
        }
        val nameView = TextView(this).apply {
            // **كود الصنف جنب الاسم** في السطر — من غير ما يبقى عمود جديد يزنّ الشاشة.
            text = if (code.isNullOrBlank()) name else "$name · " + Tokens.ltr(code)
            textSize = 13f
            setTextColor(Tokens.textPrimary)
            maxLines = 2
        }
        // **استعلام السعر من سطر الفاتورة**: دوس على اسم الصنف تشوف كل مرة اشتريته فيها.
        if (productId != null) {
            nameView.setOnClickListener { PriceQuery.show(this@NewInvoiceActivity, db, productId, name) }
        }
        // **الاسم وتحته «المتاح»**: نفس الرقم اللي في قايمة الاختيار، بالوحدة الصغرى.
        val nameCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        nameCol.addView(nameView)
        if (productId != null && onHand != null) {
            val avail = availableLine(onHand, unit)
            availViews[productId] = avail
            nameCol.addView(avail)
        }
        row.addView(nameCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1.6f))
        val qty = Tokens.field(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText("1")
            hint = "كمية"
            textSize = 13f
            gravity = android.view.Gravity.CENTER
            addTextChangedListener(simpleWatcher())
        }
        field(qty)
        row.addView(qty, LinearLayout.LayoutParams(dp(56), ViewGroup.LayoutParams.WRAP_CONTENT))
        val priceView = Tokens.field(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            // **صيغة واحدة للأرقام في البرنامج**: 6,240.00 مش 6240.0.
            setText(if (price == 0.0) "" else Paper.amount(price))
            hint = "سعر"
            textSize = 13f
            gravity = android.view.Gravity.CENTER
            addTextChangedListener(simpleWatcher())
        }
        field(priceView)
        row.addView(priceView, LinearLayout.LayoutParams(dp(80), ViewGroup.LayoutParams.WRAP_CONTENT))
        // زر الوحدة دايمًا موجود في عموده: «كيس/كرتونة» لو الصنف له وحدة كبيرة، وإلا وحدة القطعة.
        val unitLabel = Tokens.chip(this, unit ?: "قطعة")
        val del = Tokens.action(this, "✕").apply {
            textSize = 11f
            minHeight = 0
            minimumHeight = 0
            setPadding(0, dp(4), 0, dp(4))
        }
        row.addView(del, LinearLayout.LayoutParams(dp(48), ViewGroup.LayoutParams.WRAP_CONTENT))

        // **مستويات الوحدة** (حبة ← باكت ← شدة ← كرتونة): السطر بيختار أي مستوى، والمعامل
        // اللي بيوصل للوحدة الصغرى هو اللي بيتخزّن على البند — فالمخزون والإجمالي يتحسبوا صح.
        val levels = productId?.let { db.units(it) } ?: emptyList()
        var holder: Row? = null
        val unitBtn: TextView? = if (levels.size > 1) Tokens.chip(this, unit ?: levels.first().name, tappable = true).apply {
            setOnClickListener {
                val r = holder ?: return@setOnClickListener
                pickUnit(r)
                // **وتكلفة السطر بتتبع الوحدة** بنفس المعامل: ما ينفعش السعر يبقى للكرتونة
                // والتكلفة تفضل للقطعة — الربح هيطلع غلط.
                r.costPerPiece?.let { per ->
                    r.unitCost = Money.round2(per * r.factor)
                    r.hint?.text = "التكلفة المسجّلة: ${Paper.money(r.unitCost!!)}"
                }
                text = r.unit ?: levels.first().name
                linesDirty = true
                recalc()
            }
        } else null
        if (unitBtn != null) {
            row.addView(unitBtn, LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT))
        } else {
            row.addView(unitLabel, LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT))
        }

        val card = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(4), dp(2), dp(4), dp(2))
            addView(row)
        }
        // **صف تاريخ الصلاحية** جوّه كارت البند: بيظهر على الشراء بس (بيتخفي في `paintExpiry`).
        val expiryChip = Tokens.chip(this, "تاريخ الصلاحية: —", tappable = true)
        val clearExpiry = Tokens.action(this, "✕").apply {
            textSize = 11f
            minHeight = 0
            minimumHeight = 0
            setPadding(0, dp(2), 0, dp(2))
            contentDescription = "مسح تاريخ الصلاحية"
        }
        val expiryRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            addView(expiryChip, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(clearExpiry, LinearLayout.LayoutParams(dp(40), ViewGroup.LayoutParams.WRAP_CONTENT))
            visibility = View.GONE
        }
        card.addView(expiryRow)
        Tokens.cardify(card)
        // **التكلفة اللي هتتحفظ مع البند ظاهرة على السطر** — أو مصدر سعر الشراء (مورد وتاريخ).
        // من غيرها المستخدم ما يعرفش إن الربح هيطلع غلط، وما بيلاقيش من فين جت التكلفة.
        val hint = costNote ?: unitCost?.takeIf { it > 0 }?.let { "التكلفة المسجّلة: ${Paper.money(it)}" }
        val hintView: TextView? = if (hint != null) {
            TextView(this).apply {
                text = hint
                textSize = 11f
                setTextColor(Tokens.textFaint)
                setPadding(dp(4), 0, dp(4), dp(2))
            }.also { card.addView(it) }
        } else null
        linesBox.addView(card)
        // **تكلفة القطعة** هي اللي بتتحفظ في الحساب، وتكلفة السطر = تكلفة القطعة × معامل وحدته.
        val f0 = if (factor > 1.0) factor else 1.0
        val perPiece = unitCost?.takeIf { it > 0 }?.let { Money.round2(it / f0) }
        val r = Row(productId, name, unit, factor, qty, priceView, unitBtn, levels, unitCost, perPiece, hintView, expiry, expiryChip, expiryRow)
        unitBtn?.text = unit ?: levels.firstOrNull()?.name ?: "وحدة"
        holder = r
        rows.add(r)
        paintExpiry(r)
        del.setOnClickListener {
            linesBox.removeView(card)
            rows.removeAll { it.qty === qty }
            linesDirty = true
            recalc()
        }
        linesDirty = true
        recalc()
    }

    /**
     * **اختيار مستوى الوحدة على السطر**: حبة/باكت/شدة/كرتونة. القايمة بتقول كل مستوى
     * بيساوي كام وحدة صغرى وبكام، والسعر اللي هيبدأ بيه السطر (نفس ترتيب `lineStartPrice`).
     */
    private fun pickUnit(r: Row) {
        if (r.levels.isEmpty()) return
        val smallest = r.levels.first().name
        val labels = r.levels.map { l ->
            val factorText = if (l.level == 1) "" else " · " + Paper.qtyText(l.factor) + " " + smallest
            val price = r.productId?.let { db.lineStartPrice(partyId, it, l.factor) }
            val priceText = price?.let { " — " + Paper.money(it) } ?: ""
            l.name + factorText + priceText
        }.toTypedArray()
        Tokens.dialog(this)
            .setTitle("الوحدة")
            .setItems(labels) { _, which ->
                val l = r.levels.getOrNull(which) ?: return@setItems
                r.unit = l.name
                r.factor = l.factor
                r.unitBtn?.text = l.name
                // **نفس المعادلة في الاتجاهين**: قايمة العميل × المعامل ← سعر المستوى ← سعر الصغرى × المعامل.
                r.productId?.let { pid ->
                    db.lineStartPrice(partyId, pid, l.factor)?.let { p -> r.price.setText(Paper.amount(p)) }
                }
                linesDirty = true
                recalc()
            }
            .show()
    }

    private fun simpleWatcher() = object : android.text.TextWatcher {
        override fun afterTextChanged(s: android.text.Editable?) = recalc()
        override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
    }

    /** اختيار طرف: بحث بالاسم، والقايمة بتتحدث مع الكتابة. */
    private fun pickParty() {
        val kind = if (type == "purchase" || type == "purchase_return") "supplier" else "customer"
        val input = Tokens.field(this).apply { hint = "ابحث بالاسم"; setText(partyName.text) }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        fun fill(q: String?) {
            list.removeAllViews()
            for (p in db.partiesPage(0, 20, kind, q)) {
                list.addView(Tokens.action(this, "").apply {
                    text = "${p.name} — ${Paper.money(p.balance)}"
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
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(input)
            addView(scroll)
        }
        fill(input.text.toString())
        Tokens.dialog(this).setTitle("اختر الطرف").setView(box).setNegativeButton("إلغاء", null).show()
    }

    /** يفضّي سطور الشاشة — لما المرتجع بياخد بنود الفاتورة الأصلية. */
    private fun clearRows() {
        linesBox.removeAllViews()
        rows.clear()
        linesDirty = true
    }

        /**
     * اختيار صنف: بحث، ودوس عليه يتحط في الفاتورة بسعره.
     * **أيقونة الكاميرا جوّه خانة البحث**: اللي بيتقرا بيتحط في الخانة على طول ويفلتر النتائج،
     * ولو مفيش صنف بالباركود الخانة بتفضل بالنص ورسالة بتقول كده.
     * `prefill` = نص ابتدائي (مثلاً باركود اتمسح قبل كده).
     */
    private fun pickProduct(prefill: String? = null) {
        lateinit var search: Tokens.SearchBox
        search = Tokens.searchWithScan(this, "ابحث باسم الصنف أو الكود أو الباركود") {
            scanBarcodeInto { code ->
                search.field.setText(code)
                if (db.byBarcode(code) == null) {
                    Tokens.dialog(this)
                        .setTitle("مفيش صنف بالباركود ده")
                        .setMessage(
                            "مسحت ${Tokens.ltr(code)} ومفيش صنف مسجّل عليه الباركود ده.\n" +
                                "الخانة فضلت بالنص — تقدر تدور عليه بالاسم أو تمسح تاني.",
                        )
                        .setPositiveButton("تمام", null)
                        .show()
                }
            }
        }
        val input = search.field
        if (!prefill.isNullOrBlank()) input.setText(prefill)
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        fun fill(q: String?) {
            list.removeAllViews()
            for (p in db.itemsPage(0, 15, q)) {
<<<<<<< HEAD
                // **«المتاح» تحت اسم الصنف**: الرقم مع الصف في نفس الاستعلام (مش استعلام لكل صنف)،
                // وبالوحدة الصغرى. الصفر بلون هادي مش أحمر.
                val card = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                }
                card.addView(Tokens.action(this, "").apply {
                    text = p.name
=======
                list.addView(Tokens.action(this, "").apply {
                    text = (if (p.code.isNullOrBlank()) "" else "[" + p.code + "] ") + p.name + " — متاح " + Paper.money(p.onHand)
>>>>>>> 060143d8 (Native: rep commission (frozen per document), editable paper template, item alt code)
                    textSize = 13f
                    setOnClickListener {
                        val isSale = type == "cash_sale" || type == "credit_sale"
                        if (isSale) {
                            // **سعر البند على البيع**: قايمة العميل ← آخر سعر اتباع له ← سعر الصنف.
                            val price = db.suggestedPrice(partyId, p.id) ?: db.salePrice(p.id)
                            // **وتكلفته تتثبت مع البند** من كارت الصنف أو من آخر سعر شراء،
                            // والصنف اللي لسه من غير تكلفة بيتقال صريح بدل ربح ١٠٠٪ وهمي.
                            val cost = db.lineUnitCost(type, p.id, 1.0, price, null)
                            addRow(
                                p.id, p.name, p.unit, price,
                                unitCost = cost,
                                costNote = if (cost > 0) {
                                    "التكلفة المسجّلة: ${Paper.money(cost)}"
                                } else {
                                    "من غير تكلفة — اكتب تكلفة الصنف في كارت الصنف أو سجّل شراءه"
                                },
                                onHand = p.onHand,
                            )
                        } else {
                            // **على الشراء**: آخر سعر شراء من نفس المورد ← آخر سعر شراء من أي مورد
                            // ← كارت الصنف ← فاضي (واللي يكتب السعر). والسطر بيقول السعر جاي من مين وإمتى.
                            val start = db.purchaseStartPrice(p.id, partyId)
                            val note = when (start.source) {
                                "same_supplier" -> "آخر شراء من ${start.supplier ?: "المورد"} · ${Paper.money(start.price)}" +
                                    (start.date?.let { " · " + dateText(it) } ?: "")
                                "any_supplier" -> "مفيش شراء من المورد ده — آخر شراء من ${start.supplier ?: "مورد تاني"} · ${Paper.money(start.price)}" +
                                    (start.date?.let { " · " + dateText(it) } ?: "")
                                "card" -> "مفيش شراء سابق للصنف — السعر من كارت الصنف"
                                else -> "مفيش شراء سابق ولا تكلفة على الكارت — اكتب سعر الشراء"
                            }
                            addRow(p.id, p.name, p.unit, start.price, costNote = note, onHand = p.onHand)
                        }
<<<<<<< HEAD
=======
                        addRow(p.id, p.name, p.unit, price, code = p.code)
>>>>>>> 060143d8 (Native: rep commission (frozen per document), editable paper template, item alt code)
                        (scroll.parent as? android.app.Dialog)?.dismiss()
                    }
                })
                card.addView(availableLine(p.onHand, p.unit))
                list.addView(card)
            }
        }
        input.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) = fill(s?.toString())
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(search.view)
            addView(scroll)
        }
        fill(input.text.toString())
        Tokens.dialog(this).setTitle("أضف صنف").setView(box).setNegativeButton("إلغاء", null).show()
    }

    /**
     * **اختيار المندوب**: من قايمة المناديب، أو إضافة مندوب جديد من هنا لو مش موجود.
     * ميزة مدفوعة: اللي مش مفعّل بتطلعله رسالة تفعيل بدل ما القايمة تفتح.
     */
    private fun pickRep() {
        if (!StoreInfo.isPaid(this)) {
            Tokens.dialog(this)
                .setMessage("عمولة المندوب من ميزات النسخة المدفوعة — محتاج تفعيل من الإعدادات.")
                .setPositiveButton("تمام", null)
                .show()
            return
        }
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(box) }
        fun fill() {
            box.removeAllViews()
            box.addView(Tokens.action(this, "").apply {
                text = "بدون مندوب"
                setOnClickListener {
                    repId = null; repName = null; repRate = 0.0; repFixed = 0.0
                    paintRep()
                    (scroll.parent as? android.app.Dialog)?.dismiss()
                }
            })
            for (r in db.reps()) {
                val basis = buildString {
                    if (r.rate > 0) append("نسبة ").append(Tokens.editNumber(r.rate)).append("٪")
                    if (r.fixed > 0) { if (isNotEmpty()) append(" + "); append("ثابت ").append(Tokens.money(r.fixed)) }
                    if (isEmpty()) append("من غير عمولة")
                }
                box.addView(Tokens.action(this, "").apply {
                    text = r.name + " — " + basis
                    textSize = 13f
                    setOnClickListener {
                        repId = r.id; repName = r.name; repRate = r.rate; repFixed = r.fixed
                        paintRep()
                        recalc()
                        (scroll.parent as? android.app.Dialog)?.dismiss()
                    }
                })
            }
            box.addView(Tokens.action(this, "").apply {
                text = "أضف مندوب جديد"
                setOnClickListener {
                    addRepInline()
                    fill()
                }
            })
        }
        fill()
        Tokens.dialog(this).setTitle("اختر المندوب").setView(scroll).setNegativeButton("إلغاء", null).show()
    }

    /** **مندوب جديد من نفس الشاشة** — الاسم والنسبة والمبلغ الثابت، وبيتحفظ في قايمة المناديب. */
    private fun addRepInline() {
        val box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val name = Tokens.field(this).apply { hint = "اسم المندوب"; textSize = 15f }
        val rate = Tokens.field(this).apply {
            hint = "نسبة ٪ (اختياري)"; textSize = 15f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
        }
        val fixed = Tokens.field(this).apply {
            hint = "مبلغ ثابت لكل فاتورة (اختياري)"; textSize = 15f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
        }
        box.addView(name); box.addView(rate); box.addView(fixed)
        Tokens.dialog(this).setTitle("مندوب جديد").setView(box)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("احفظ") { _, _ ->
                val n = name.text.toString().trim()
                if (n.isEmpty()) return@setPositiveButton
                val id = db.saveRep(n, "", Tokens.parseNumber(rate.text) ?: 0.0, Tokens.parseNumber(fixed.text) ?: 0.0)
                val saved = db.rep(id)
                if (saved != null) {
                    repId = saved.id; repName = saved.name; repRate = saved.rate; repFixed = saved.fixed
                    paintRep()
                    recalc()
                }
            }
            .show()
    }

    /** سطر المندوب على الشاشة: الاسم وأساس عمولته. */
    private fun paintRep() {
        val name = repName
        repView.text = when {
            name.isNullOrBlank() -> "المندوب: —"
            repRate > 0 && repFixed > 0 -> "المندوب: $name · " + Tokens.editNumber(repRate) + "٪ + " + Tokens.money(repFixed)
            repRate > 0 -> "المندوب: $name · نسبة " + Tokens.editNumber(repRate) + "٪"
            repFixed > 0 -> "المندوب: $name · ثابت " + Tokens.money(repFixed)
            else -> "المندوب: $name"
        }
    }

    /** اختيار الفاتورة الأصلية للمرتجع: بحث برقم المستند. */
    private fun pickRefInvoice() {
        val input = Tokens.field(this).apply { hint = "رقم الفاتورة" }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        fun fill(q: String?) {
            list.removeAllViews()
            for (inv in db.pageInvoices(0, 15, q)) {
                list.addView(Tokens.action(this, "").apply {
                    text = "${Tokens.ltr(inv.number)} · ${inv.partyName} · ${Paper.money(inv.total)}"
                    textSize = 13f
                    setOnClickListener {
                        refInvoiceId = inv.id
                        // **ضريبة المرتجع بنسبة الفاتورة الأصلية** — مش بنسبة الشركة النهاردة.
                        taxRate = db.invoiceTaxRate(inv.id)
                        refView.text = "الفاتورة الأصلية: ${Tokens.ltr(inv.number)} · ${inv.partyName}" +
                            (if (taxRate != 0.0) " · ضريبة " + taxRateText(taxRate) + "٪" else "")
                        // **المرتجع بياخد أسعار الفاتورة الأصلية وتكلفتها وقت البيع** — مش سعر النهاردة.
                        val src = db.returnSource(inv.id)
                        if (src != null && src.lines.isNotEmpty()) {
                            clearRows()
                            for (l in src.lines) {
                                addRow(
                                    l.productId, l.productName, l.unit, l.price, l.unitFactor,
                                    unitCost = l.unitCost,
                                    costNote = "من الأصل ${Tokens.ltr(src.number)} · ${Paper.money(l.price)}",
                                )
                            }
                            for (i in src.lines.indices) if (i < rows.size) {
                                val q = src.lines[i].qty
                                rows[i].qty.setText(if (q == Math.floor(q)) q.toLong().toString() else q.toString())
                            }
                            // **الطرف من الأصل** لو الشاشة لسه فاضية — وبيبان في خانته ويتعدّل عادي.
                            if (partyId == null && !src.partyId.isNullOrBlank()) {
                                partyId = src.partyId
                                partyName.setText(src.partyName)
                            }
                        }
                        recalc()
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
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            addView(input)
            addView(scroll)
        }
        Tokens.dialog(this).setTitle("الفاتورة الأصلية").setView(box).setNegativeButton("إلغاء", null).show()
    }

    private fun load(id: String) {
        val d = db.invoiceDetail(id) ?: return
        type = d.type
        partyId = d.partyId
        partyName.setText(d.partyName)
        discount.setText(d.discount.toString())
        extra.setText(d.extraCharges.toString())
        paid.setText(d.paidStored.toString())
        notes.setText(d.notes ?: "")
        refund.setText(d.refundCash.toString())
        refInvoiceId = d.refInvoiceId
        val refId = d.refInvoiceId
        if (refId != null) refView.text = "الفاتورة الأصلية: " + (db.invoiceNumber(refId) ?: refId)
        for (p in d.paidParts) partFields[p.method]?.setText(p.amount.toString())
        repId = d.repId
        repName = d.repName
        repRate = d.commissionRate
        repFixed = d.commissionFixed
        paintRep()
        storedTotal = d.total
        storedTax = d.taxAmount
        taxRate = d.taxRate
        extraRaw = d.extraChargesRaw
        loadedExtra = d.extraCharges
        // **السطر بيتحمّل بمعرّف صنفه ومعامل وحدته وتكلفته وتاريخ صلاحيته**: من غيرهم التعديل
        // بيفصل الفاتورة عن المخزون وعن تشغيلات الصلاحية، وتكلفة البيع بتتغيّر مع كارت الصنف.
        for (l in d.lines) addRow(l.productId, l.productName, l.unit, l.price, l.unitFactor, unitCost = l.unitCost, expiry = l.expiry)
        // الكميات من المستند نفسه
        for (i in d.lines.indices) if (i < rows.size) {
            val q = d.lines[i].qty
            rows[i].qty.setText(if (q == Math.floor(q)) q.toLong().toString() else q.toString())
        }
        paintTypes()
        linesDirty = false
        paidTouched = false
        recalc()
    }

    /** للاختبار: نفس المسار اللي الشاشة بتحفظ بيه، من غير لمس الواجهة. */
    internal fun draftForTest(): BackupStore.InvoiceDraft = draft()

    internal fun setTypeForTest(t: String) {
        type = t
        paintTypes()
        recalc()
    }

    internal fun setPaidForTest(v: String) {
        paid.setText(v)
    }

    internal fun setPartyForTest(id: String?, name: String) {
        partyId = id
        partyName.setText(name)
    }

    /** للاختبار: بند كامل زي ما الشاشة بتضيفه، بتاريخ صلاحية أو من غيره. */
    internal fun addLineForTest(name: String, qty: Double, price: Double, expiry: String? = null) {
        addRow(null, name, "قطعة", price, 1.0, expiry = expiry)
        rows.last().qty.setText(qty.toString())
    }

    /** للاختبار: التاريخ اللي على البند كما هو على الشاشة. */
    internal fun lineExpiryForTest(index: Int): String? = rows.getOrNull(index)?.expiry

    private fun save() {
        // **النسبة الوقتية عند الحفظ**: فاتورة جديدة (مش تعديل ولا مرتجع) بتاخد نسبة الشركة
        // لحظة الحفظ، مش لحظة فتح الشاشة — لو المستخدم راح غيّرها في الإعدادات ورجع، المستند
        // لازم يتجمّد على اللي شافه وقت الحفظ. التعديل والمرتجع بيفضلوا على نسبتهم المحفوظة.
        if (invoiceId == null && refInvoiceId == null) {
            taxRate = db.taxRate()
            recalc()
        }
        val d = draft()
        if (d.lines.isEmpty()) {
            Tokens.dialog(this).setMessage("الفاتورة مالهاش أصناف").setPositiveButton("تمام", null).show()
            return
        }
        if (d.partyId == null && d.partyName.isEmpty() && type != "cash_sale") {
            Tokens.dialog(this).setMessage("اكتب اسم الطرف أو اختاره من القايمة").setPositiveButton("تمام", null).show()
            return
        }
        val id = invoiceId
        val totalText = Paper.money(d.total)
        val msg = if (id == null) {
            "هتتحفظ فاتورة جديدة بإجمالي $totalText"
        } else if (!linesDirty && storedTotal != null && Math.abs(storedTotal!! - d.computedTotal) > 0.004) {
            "هيتحفظ بنفس الإجمالي المحفوظ $totalText (البنود ما اتغيّرتش)"
        } else {
            "هيتحفظ بإجمالي $totalText (من البنود" + (if (d.tax != 0.0) " + ضريبة القيمة المضافة ${Paper.money(d.tax)}" else "") + ")"
        }
        Tokens.dialog(this)
            .setMessage(msg)
            .setNegativeButton("رجوع", null)
            .setPositiveButton("احفظ") { dialog, _ ->
                if (saving) return@setPositiveButton
                saving = true
                (dialog as? AlertDialog)?.getButton(AlertDialog.BUTTON_POSITIVE)?.isEnabled = false
                // **الحفظ بره خيط الواجهة**: الحساب كله (سلسلة + أرصدة + ملف) بيتعمل مرة واحدة،
                // والشاشة بتفضل مستجيبة بشريط «بيحفظ…».
                val progress = android.app.ProgressDialog.show(this, "", "بيحفظ…", true, false)
                Thread {
                    val error = try {
                        // **بنقفل الشاشة مش بنفتح شاشة جديدة**: اللي تحتها (الفاتورة أو القايمة)
                        // بيعيد تحميل نفسه في `onResume`، فمافيش شاشات قديمة متراكمة ولا أرقام بايتة.
                        if (id == null) {
                            db.saveInvoice(d, newId)
                        } else {
                            db.updateInvoice(id, d)
                        }
                        runOnUiThread { progress.dismiss(); finish() }
                        null
                    } catch (e: Throwable) {
                        e
                    }
                    if (error != null) {
                        runOnUiThread {
                            saving = false
                            progress.dismiss()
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
