package com.almandoub.nativeapp

import android.app.Activity
import android.app.AlertDialog
import android.graphics.Color
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/** **إضافة أو تعديل صنف**: الاسم والكود والباركود والوحدة والوحدة الكبيرة والأسعار وحد الطلب. */
class ItemEditActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private var itemId: String? = null
    private lateinit var name: EditText
    private lateinit var code: EditText
    private lateinit var barcode: EditText
    private lateinit var altCode: EditText
    /** **قسم الصنف** (#94) — حقل واحد، والقايمة المقترحة من الأقسام المستخدمة + «بقالة»/«مشروبات». */
    private lateinit var category: EditText
    private lateinit var unit: EditText
    private lateinit var unit2: EditText
    private lateinit var factor: EditText
    private lateinit var unit2Price: EditText
    private lateinit var unit3: EditText
    private lateinit var factor3: EditText
    private lateinit var unit3Price: EditText
    private lateinit var unit4: EditText
    private lateinit var factor4: EditText
    private lateinit var unit4Price: EditText
    private lateinit var salePrice: EditText
    private lateinit var costPrice: EditText
    private lateinit var minQty: EditText
    private lateinit var qty: EditText
    private var saving = false
    private val newId = java.util.UUID.randomUUID().toString()
    /** **عروض الكميات**: صفوف «من كمية + السعر» اللي على الشاشة دلوقتي. */
    private lateinit var tiersBox: LinearLayout
    private val tierRows = ArrayList<Pair<EditText, EditText>>()
    /** **عروض الكميات** (نسبة/مبلغ/هدية): «من كمية» + النوع + القيمة. */
    private lateinit var offersBox: LinearLayout
    private val offerRows = ArrayList<Triple<EditText, TextView, EditText>>()
    private val offerKinds = ArrayList<String>()

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        db = AndroidDb.get(this)
        itemId = intent.getStringExtra("id")
        buildUi()
        itemId?.let { load(it) }
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun field(parent: LinearLayout, label: String, decimal: Boolean = true): EditText {
        parent.addView(TextView(this).apply { text = label; textSize = 13f; setPadding(0, dp(6), 0, 0) })
        val e = Tokens.field(this).apply {
            textSize = 15f
            inputType = if (decimal) {
                InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL or InputType.TYPE_NUMBER_FLAG_SIGNED
            } else {
                InputType.TYPE_CLASS_TEXT
            }
        }
        parent.addView(e)
        return e
    }

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(16), dp(16), dp(16))
        }
        root.addView(TextView(this).apply {
            text = if (itemId == null) "صنف جديد" else "تعديل صنف"
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setPadding(0, 0, 0, dp(8))
        })
        name = field(root, "الاسم", decimal = false)
        code = field(root, "الكود (اختياري)", decimal = false)
        // **الباركود خانة لوحدها جنب زر المسح**: الكود رقم الصنف عند التاجر، والباركود هو اللي
        // على العلبة وبيتقرا بالكاميرا — مش نفس الحاجة، وصنف ممكن يكون له الاتنين.
        val barcodeRow = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        val barcodeCol = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        barcode = field(barcodeCol, "الباركود (اختياري)", decimal = false)
        barcodeRow.addView(barcodeCol, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        barcodeRow.addView(Tokens.action(this, "امسح").apply {
            setOnClickListener { scanBarcode() }
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
            gravity = android.view.Gravity.BOTTOM
            setMargins(dp(6), 0, 0, 0)
        })
        root.addView(barcodeRow)
        altCode = field(root, "الرقم البديل (اختياري) — البحث بيلاقي الصنف بيه كمان", decimal = false)
        // **القسم**: حقل مكتوب + شرايح سريعة من الأقسام اللي عندك.
        category = field(root, "القسم (بقالة · مشروبات · …)", decimal = false)
        val chips = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(0, dp(4), 0, dp(8))
        }
        val known = try { db.categories() } catch (e: Throwable) { listOf("بقالة", "مشروبات") }
        for (name in known.take(6)) {
            val chip = Tokens.action(this, name)
            chip.textSize = 12f
            chip.setOnClickListener { category.setText(name) }
            chips.addView(chip, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(2, 0, 2, 0) })
        }
        root.addView(chips)
        unit = field(root, "الوحدة (قطعة · كيلو …)", decimal = false)
        unit2 = field(root, "الوحدة الكبيرة (كرتونة …)", decimal = false)
        factor = field(root, "معامل الوحدة الكبيرة (مثال: ١٢ لو الكرتونة ١٢ قطعة)")
        unit2Price = field(root, "سعر الوحدة الكبيرة")
        unit = field(root, "الوحدة الصغرى (حبة · قطعة …)", decimal = false)
        unit2 = field(root, "المستوى التاني (باكت …)", decimal = false)
        factor = field(root, "كام وحدة صغرى في المستوى التاني (مثال: ٢٠ لو الباكت ٢٠ حبة)")
        unit2Price = field(root, "سعر المستوى التاني (اختياري)")
        // **مستويين كمان**: كرتونة ← شدة ← باكت ← حبة. المعامل **لكل خطوة** (كام من اللي
        // تحته في المستوى ده)، والبرنامج بيضربهم في بعض — مش معامل واحد للكل.
        unit3 = field(root, "المستوى التالت (شدة …)", decimal = false)
        factor3 = field(root, "كام وحدة من المستوى التاني في التالت (مثال: ١٠)")
        unit3Price = field(root, "سعر المستوى التالت (اختياري)")
        unit4 = field(root, "المستوى الرابع (كرتونة …)", decimal = false)
        factor4 = field(root, "كام وحدة من المستوى التالت في الرابع (مثال: ١٢)")
        unit4Price = field(root, "سعر المستوى الرابع (اختياري)")
        root.addView(TextView(this).apply {
            text = "المستويات بالترتيب من الأصغر للأكبر: حبة ثم باكت ثم شدة ثم كرتونة. " +
                "كل مستوى بيمسك المعامل اللي تحته (١٠ شدة × ١٢ كرتونة × ٢٠ حبة = ٢٤٠٠ حبة في الكرتونة). " +
                "المستوى اللي مالهوش اسم أو معامله ١ بيتقفل واللي بعده كمان."
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(8), 0, 0)
        })
        // **عروض الكميات (شرائح سعرية)**: من كمية إلى سعر، والشرائح بالوحدة الصغرى.
        // الشرائح مرتبة بالكمية عند الحفظ، والصنف اللي بلا شرائح سعره العادي زي ما هو.
        root.addView(TextView(this).apply {
            text = "عروض الكميات (شرائح سعرية)"
            textSize = 16f
            setTextColor(Tokens.textPrimary)
            setPadding(0, dp(14), 0, 0)
        })
        root.addView(TextView(this).apply {
            text = "من كمية إلى سعر الوحدة الصغرى. الكمية ١٢ و«من ١٠ يبقى ٩» تبقى بسعر ٩، والكمية أقل من أول شريحة بسعرها العادي."
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(4), 0, dp(4))
        })
        tiersBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(tiersBox)
        root.addView(Tokens.action(this, "أضف شريحة").apply { setOnClickListener { tierRow() } })

        // **عروض الكميات**: نفس الفكرة بس خصم أو هدية بدل سعر — زي عروض البرنامج القديم بالحرف.
        root.addView(TextView(this).apply {
            text = "عروض الكميات (خصم أو هدية)"
            textSize = 16f
            setTextColor(Tokens.textPrimary)
            setPadding(0, dp(14), 0, 0)
        })
        root.addView(TextView(this).apply {
            text = "من كمية إلى نسبة خصم، أو مبلغ خصم، أو وحدات هدية. الأقوى واحد بس بيتطبق على السطر، والهدية بتتضاف كسطر بسعر صفر."
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(4), 0, dp(4))
        })
        offersBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(offersBox)
        root.addView(Tokens.action(this, "أضف عرض").apply { setOnClickListener { offerRow() } })

        salePrice = field(root, "سعر البيع")
        costPrice = field(root, "سعر التكلفة")
        // **`price_edit`**: اللي مش مسموح له بتعديل سعر البيع يشوفه ومش يغيّره.
        if (!StoreInfo.can(this, "price_edit")) {
            salePrice.isEnabled = false
            salePrice.setTextColor(Tokens.textMuted)
        }
        // **`purchase_cost`**: سعر التكلفة يتخبى على اللي مش مسموح له — والقيمة زي ما هي،
        // فالحفظ ما بيصفّرش التكلفة (الخانة مقفولة مش فاضية).
        if (!StoreInfo.can(this, "purchase_cost")) {
            costPrice.isEnabled = false
            costPrice.setTextColor(Tokens.textMuted)
        }
        minQty = field(root, "حد الطلب")
        // **الرصيد للقراءة بس** (قرار مينا ١٧ ديسمبر): أي تغيير في المخزون يمر على «جرد»
        // ويسجّل حركة، عشان الرقم يبقى من مصدر واحد. الخانة بتعرض المخزّن ومش بتتعدّل.
        qty = field(root, "المخزون المسجّل (بيتغيّر من الجرد)").apply {
            isEnabled = false
            setTextColor(Tokens.textMuted)
        }

        root.addView(Tokens.action(this, "احفظ", primary = true).apply { setOnClickListener { save() } })
        // **صور الصنف** (١ يناير ٢٠٢٧): بتتفتح على الشاشة اللي بتشتغل بأي معرّف — صور ملفات
        // على القرص مش BLOB، وبتنزل مع «نسخة الصور».
        if (itemId != null) {
            root.addView(Tokens.action(this, "").apply {
                text = "صور الصنف"
                setOnClickListener { openPhotos(itemId!!, "صور الصنف") }
            })
        }
        // **إيقاف الصنف / رجوعه للبيع** (قرار مينا ٧ ديسمبر): الصنف اللي اتعملت عليه فواتير ما
        // بيتشالش — بيتوقف. الموقوف بيختفي من البيع والطلب، ويفضل في الفواتير والتقارير.
        if (itemId != null) {
            stopBtn = Tokens.action(this, "")
            stopBtn.setOnClickListener { toggleStop() }
            root.addView(stopBtn)
            paintStop()
        }
        // **`products`**: حذف الصنف تابع لمفتاح الأصناف، مش مفتاح الفواتير.
        if (itemId != null && StoreInfo.can(this, "products")) {
            root.addView(Tokens.action(this, "").apply {
                text = "احذف الصنف"
                setOnClickListener {
                    val refusal = db.deleteItem(itemId!!)
                    if (refusal != null) {
                        // **مش طريق مسدود**: الصنف اللي ليه تاريخ بيتوقف بدل ما يتشال.
                        Tokens.dialog(this@ItemEditActivity)
                            .setMessage(refusal)
                            .setNegativeButton("رجوع", null)
                            .setPositiveButton("أوقفه") { _, _ -> toggleStop() }
                            .show()
                    } else {
                        Tokens.dialog(this@ItemEditActivity).setMessage("اتشال الصنف. تمام؟")
                            .setPositiveButton("تمام", null).show()
                        finish()
                    }
                }
            })
        }
        setContentView(ScrollView(this).apply { addView(root) })
    }

    /** **وقت الإيقاف**: فاضي = الصنف بيتباع. بيتحفظ مع أي تعديل فما بيرجعش موقوف لوحده. */
    private var stoppedAt: String? = null
    private lateinit var stopBtn: android.widget.TextView

    /** فتح شاشة الصور لأي معرّف — نفس الشاشة بتشتغل للفاتورة والطرف كمان. */
    private fun openPhotos(id: String, label: String) {
        startActivity(
            android.content.Intent(this, PhotosActivity::class.java)
                .putExtra(PhotosActivity.EXTRA_DOC_ID, id)
                .putExtra(PhotosActivity.EXTRA_TITLE, label),
        )
    }

    private fun paintStop() {
        if (!::stopBtn.isInitialized) return
        stopBtn.text = if (stoppedAt == null) "أوقف الصنف (مش بيتباع)" else "رجّعه للبيع"
    }

    /** إيقاف/رجوع: بيكتب الحالة في القاعدة، وبيفضل على الشاشة من غير ما يقفلها. */
    private fun toggleStop() {
        val id = itemId ?: return
        val stopping = stoppedAt == null
        val whenIso = if (stopping) java.time.Instant.now().toString() else null
        val refusal = db.setItemStopped(id, whenIso)
        if (refusal != null) {
            Tokens.dialog(this).setMessage(refusal).setPositiveButton("تمام", null).show()
            return
        }
        stoppedAt = whenIso
        paintStop()
        Tokens.dialog(this)
            .setMessage(
                if (stopping) "اتوقف الصنف — مش هيظهر في قوايم البيع ولا صفحة الطلب، ويفضل في الفواتير والتقارير."
                else "رجع للبيع — هيظهر تاني في قوايم البيع.",
            )
            .setPositiveButton("تمام", null)
            .show()
    }

    private fun load(id: String) {
        val d = db.itemDetail(id) ?: return
        stoppedAt = d.stoppedAt
        paintStop()
        name.setText(d.name)
        code.setText(d.code ?: "")
        barcode.setText(d.barcode ?: "")
        altCode.setText(d.altCode ?: "")
        category.setText(d.category ?: "")
        unit.setText(d.unit ?: "")
        unit2.setText(d.unit2Name ?: "")
        factor.setText(if (d.unit2Factor > 1.0) Tokens.editNumber(d.unit2Factor) else "")
        unit2Price.setText(if (d.unit2Price != 0.0) Tokens.editNumber(d.unit2Price) else "")
        unit3.setText(d.unit3Name ?: "")
        factor3.setText(if (d.unit3Factor > 1.0) Tokens.editNumber(d.unit3Factor) else "")
        unit3Price.setText(if (d.unit3Price != 0.0) Tokens.editNumber(d.unit3Price) else "")
        unit4.setText(d.unit4Name ?: "")
        factor4.setText(if (d.unit4Factor > 1.0) Tokens.editNumber(d.unit4Factor) else "")
        unit4Price.setText(if (d.unit4Price != 0.0) Tokens.editNumber(d.unit4Price) else "")
        salePrice.setText(Tokens.editNumber(d.salePrice))
        costPrice.setText(Tokens.editNumber(d.costPrice))
        minQty.setText(Tokens.editNumber(d.minQty))
        qty.setText(Tokens.editNumber(d.stored))
        for (t in d.tiers) tierRow(Tokens.editNumber(t.minQty), Tokens.editNumber(t.price))
        for (o in d.offers) offerRow(Tokens.editNumber(o.minQty), o.kind, Tokens.editNumber(o.value))
    }

    /** صف عرض: «من كمية» + زر النوع (نسبة/مبلغ/هدية) + القيمة + شيل. */
    private fun offerRow(minText: String = "", kind: String = "percent", valueText: String = "") {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = android.view.Gravity.CENTER_VERTICAL
        }
        val min = Tokens.field(this).apply {
            hint = "من كمية"
            textSize = 15f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(minText)
        }
        var current = if (kind == "amount" || kind == "bonus") kind else "percent"
        val kindBtn = TextView(this).apply {
            textSize = 14f
            setTextColor(Tokens.textPrimary)
            setPadding(dp(6), 0, dp(6), 0)
        }
        fun paint() {
            kindBtn.text = when (current) {
                "amount" -> "مبلغ"
                "bonus" -> "هدية"
                else -> "نسبة ٪"
            }
        }
        paint()
        kindBtn.setOnClickListener {
            current = when (current) {
                "percent" -> "amount"
                "amount" -> "bonus"
                else -> "percent"
            }
            paint()
        }
        val value = Tokens.field(this).apply {
            hint = "القيمة"
            textSize = 15f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(valueText)
        }
        row.addView(min, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(kindBtn, LinearLayout.LayoutParams(dp(64), ViewGroup.LayoutParams.WRAP_CONTENT))
        row.addView(value, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(Tokens.iconAction(this, R.drawable.ic_close, "حذف السطر").apply {
            setOnClickListener {
                offersBox.removeView(row)
                offerRows.removeAll { it.first === min }
                offerKinds.removeAt(offerRows.indexOfFirst { it.first === min }.let { if (it < 0) 0 else it }.coerceAtMost(offerKinds.size - 1))
            }
        })
        offersBox.addView(row)
        offerRows.add(Triple(min, kindBtn, value))
        offerKinds.add(current)
    }

    /** العروض من الشاشة: النوع بيتقري من الزر وقت الحفظ عشان ما يتوهش. */
    private fun offers(): List<BackupStore.QtyOffer> = offerRows.mapNotNull { (m, kindBtn, v) ->
        val min = Tokens.parseNumber(m.text) ?: 0.0
        if (min <= 0.0) return@mapNotNull null
        val kind = when (kindBtn.text.toString()) {
            "مبلغ" -> "amount"
            "هدية" -> "bonus"
            else -> "percent"
        }
        BackupStore.QtyOffer(minQty = min, kind = kind, value = Tokens.parseNumber(v.text) ?: 0.0)
    }

    /** صف شريحة: «من كمية» + «السعر» + شيل. */
    private fun tierRow(minText: String = "", priceText: String = "") {
        val row = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            gravity = android.view.Gravity.CENTER_VERTICAL
        }
        val min = Tokens.field(this).apply {
            hint = "من كمية"
            textSize = 15f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(minText)
        }
        val price = Tokens.field(this).apply {
            hint = "السعر"
            textSize = 15f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            setText(priceText)
        }
        row.addView(min, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(price, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        row.addView(Tokens.iconAction(this, R.drawable.ic_close, "حذف السطر").apply {
            setOnClickListener {
                tiersBox.removeView(row)
                tierRows.removeAll { it.first === min }
            }
        })
        tiersBox.addView(row)
        tierRows.add(min to price)
    }

    /** الشرائح من الشاشة: الشريحة اللي «من كمية» بتاعتها فاضية أو صفر بتتشال. */
    private fun tiers(): List<BackupStore.QtyTier> = tierRows.mapNotNull { (m, p) ->
        val min = Tokens.parseNumber(m.text) ?: 0.0
        if (min <= 0.0) return@mapNotNull null
        BackupStore.QtyTier(minQty = min, price = Tokens.parseNumber(p.text) ?: 0.0)
    }

    private fun num(e: EditText): Double = Tokens.parseNumber(e.text) ?: 0.0

    private fun draft() = BackupStore.ItemDraft(
        name = name.text.toString().trim(),
        code = code.text.toString().trim().ifEmpty { null },
        // **الحالة بتفضل مع التعديل**: صنف موقوف بيتعدّل ويفضل موقوف (ما بيرجعش للبيع لوحده).
        stoppedAt = stoppedAt,
        barcode = barcode.text.toString().trim().ifEmpty { null },
        altCode = altCode.text.toString().trim().ifEmpty { null },
        category = category.text.toString().trim().ifEmpty { null },
        unit = unit.text.toString().trim().ifEmpty { null },
        unit2Name = unit2.text.toString().trim().ifEmpty { null },
        unit2Factor = num(factor),
        unit2Price = num(unit2Price),
        unit3Name = unit3.text.toString().trim().ifEmpty { null },
        unit3Factor = num(factor3),
        unit3Price = num(unit3Price),
        unit4Name = unit4.text.toString().trim().ifEmpty { null },
        unit4Factor = num(factor4),
        unit4Price = num(unit4Price),
        salePrice = num(salePrice),
        costPrice = num(costPrice),
        minQty = num(minQty),
        qty = num(qty),
        tiers = tiers(),
        offers = offers(),
    )

    /** **المسح**: الكاميرا بترجّع الباركود والخانة بتتملى بيه — تقدر تعدّله قبل الحفظ. */
    private fun scanBarcode() {
        scanBarcodeInto { code -> barcode.setText(code) }
    }

    private fun save() {
        if (saving) return
        val d = draft()
        if (d.name.isEmpty()) {
            Tokens.dialog(this).setMessage("اكتب اسم الصنف").setPositiveButton("تمام", null).show()
            return
        }
        // **باركود واحد لصنف واحد**: لو الباركود متسجل على صنف تاني بنقول قبل الحفظ،
        // لأن المسح بيرجّع صنف واحد — لو اتنين ليهم نفس الباركود، الصنف الغلط هو اللي هيجي في الفاتورة.
        val owner = d.barcode?.let { db.barcodeOwner(it, itemId) }
        if (owner != null) {
            Tokens.dialog(this)
                .setTitle("الباركود مستخدم")
                .setMessage(
                    "الباركود ${Tokens.ltr(d.barcode!!)} مسجّل على «$owner» كمان.\n" +
                        "لو كمّلت، المسح هيلاقي واحد منهم بس. أكمّل؟",
                )
                .setNegativeButton("رجوع", null)
                .setPositiveButton("كمّل") { _, _ -> commit(d) }
                .show()
            return
        }
        commit(d)
    }

    private fun commit(d: BackupStore.ItemDraft) {
        if (saving) return
        saving = true
        val id = itemId
        Thread {
            val error = try {
                val ok = if (id == null) {
                    db.saveItem(d, newId)
                    true
                } else {
                    db.updateItem(id, d)
                }
                // **سطر واحد في سجل النشاط بعد نجاح الحفظ بس** — جوه `try` لوحده.
                // **التعديل بس**: `saveItem` في المتجر بيكتب سطر «إنشاء · الصنف» بنفسه، فلو
                // كتبناه هنا كمان السجل هيبقى فيه سطرين للحفظة الواحدة.
                if (ok && id != null) {
                    try {
                        ActivityLogWrite.record(
                            db,
                            id ?: newId,
                            ActivityLogWrite.DOC_ITEM,
                            "تعديل",
                            "صنف · " + d.name,
                            Tokens.money(d.salePrice) + (if (d.code.isNullOrBlank()) "" else " — كود " + d.code),
                        )
                    } catch (ignored: Throwable) {}
                }
                null
            } catch (e: Throwable) {
                e
            }
            runOnUiThread {
                saving = false
                if (error == null) {
                    // **إعلان التخطي** بعد ما الحفظ نجح (المجانية بس) — وبعدين الشاشة بتقفل.
                    AdsInterstitial.afterSave(this, adsScreen) { finish() }
                } else {
                    Tokens.dialog(this)
                        .setMessage("ماحفظتش: ${error.message}").setPositiveButton("تمام", null).show()
                }
            }
        }.start()
    }
}
