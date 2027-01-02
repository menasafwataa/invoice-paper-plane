package com.almandoub.nativeapp

import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.graphics.Color
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import com.almandoub.nativeapp.printing.PrintAction
import com.almandoub.nativeapp.printing.PrinterStore
import com.almandoub.nativeapp.printing.Receipts
import com.almandoub.nativeapp.printing.SheetAction

/**
 * **سند قبض أو صرف**: الطرف والمبلغ والطريقة والتاريخ، وممكن يتربط بفاتورة.
 * الحساب كله في `BackupStore` — الشاشة بتجمع بس.
 */
class VoucherActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private var voucherId: String? = null
    private var partyId: String? = null
    private var invoiceId: String? = null
    private var partyType = "customer"
    private var direction = "in"

    private lateinit var partyName: EditText
    private lateinit var amount: EditText
    private lateinit var method: EditText
    private lateinit var invoiceView: TextView
    private lateinit var balanceView: TextView
    private lateinit var dateView: TextView
    /** **تاريخ السند** — محفوظ مع السند: التعديل ما بينقلوش للنهاردة. */
    private var createdAt: String = java.time.Instant.now().toString()
    /** أثر السند الأصلي على رصيد طرفه — بيتشال من «قبل» وانت بتعدّل. */
    private var originalEffect: Double = 0.0
    private var originalPartyId: String? = null
    private lateinit var typeRow: LinearLayout
    private lateinit var dirRow: LinearLayout
    private var saving = false
    /** **السند للعرض بس؟** — سند موجود والدور ما لوش صلاحية تعديل السندات. */
    private var editable = true
    private val newId = java.util.UUID.randomUUID().toString()

    private val methods = listOf("نقدي", "إنستاباي", "محفظة", "تحويل", "شيك")

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        db = AndroidDb.get(this)
        voucherId = intent.getStringExtra("id")
        // **سند موجود + مفيش صلاحية «تعديل وحذف السندات» يبقى الشاشة للعرض بس** (١ يناير ٢٠٢٧):
        // قبل كده السند كان بيتعدّل ويتمسح من أي دور، ورصيد الطرف بيتغيّر من غير أي مفتاح.
        editable = voucherId == null || StoreInfo.canEditVoucher(this)
        try {
            buildUi()
            voucherId?.let { load(it) }
            // **سند جديد من شاشة الفاتورة**: الطرف والفاتورة جايين مع الـintent، والمستخدم بيكتب
            // المبلغ. مش تعديل سند — مستند جديد مربوط بالفاتورة.
            if (voucherId == null) prefillFromInvoice()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(16), dp(16), dp(16))
        }
        root.addView(TextView(this).apply {
            text = if (voucherId == null) "سند جديد" else if (editable) "تعديل سند" else "سند"
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setPadding(0, 0, 0, dp(8))
        })

        // النوع: عميل / مورد
        typeRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for ((key, label) in listOf("customer" to "عميل", "supplier" to "مورد")) {
            typeRow.addView(Tokens.action(this, "").apply {
                text = label
                textSize = 13f
                setOnClickListener { if (editable) setPartyType(key) }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        root.addView(typeRow)

        // الاتجاه: قبض / صرف
        dirRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for ((key, label) in listOf("in" to "قبض", "out" to "صرف")) {
            dirRow.addView(Tokens.action(this, "").apply {
                text = label
                textSize = 13f
                setOnClickListener { if (editable) { direction = key; paint() } }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        root.addView(dirRow)

        val partyRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        partyName = Tokens.field(this).apply { hint = "الطرف"; textSize = 14f }
        partyRow.addView(partyName, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        partyRow.addView(Tokens.action(this, "").apply {
            text = "اختر"
            setOnClickListener { if (editable) pickParty() }
        })
        root.addView(partyRow)

        amount = Tokens.field(this).apply {
            hint = "المبلغ"
            textSize = 16f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
        }
        root.addView(amount)
        amount.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) = refreshBalance()
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })

        root.addView(TextView(this).apply { text = "الطريقة"; textSize = 13f; setPadding(0, dp(8), 0, 0) })
        method = Tokens.field(this).apply { textSize = 14f; setText("نقدي") }
        root.addView(method)
        val methodRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (m in methods) {
            methodRow.addView(Tokens.action(this, "").apply {
                text = m
                textSize = 10f
                setOnClickListener { if (editable) method.setText(m) }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        root.addView(methodRow)
        // **حقول السند مقفولة في وضع العرض**: ما يتكتبش فيها حاجة ما ينفعش تتحفظ.
        if (!editable) {
            partyName.isEnabled = false
            amount.isEnabled = false
            method.isEnabled = false
        }

        val invRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        invoiceView = TextView(this).apply { text = "مربوط بفاتورة: —"; textSize = 14f }
        invRow.addView(invoiceView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        invRow.addView(Tokens.action(this, "").apply {
            text = "اختر"
            setOnClickListener { if (editable) pickInvoice() }
        })
        root.addView(invRow)

        // **تاريخ السند** (قرار مينا ٢٤ ديسمبر): بيتشاف وبيتغيّر من الشاشة — التعديل ما بينقلوش
        // للنهاردة، وإلا مكان السند في الكشف وتقرير الشهر بيتغيّروا لوحدهما.
        val dateRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        dateView = TextView(this).apply { textSize = 14f; setTextColor(Tokens.textPrimary) }
        dateRow.addView(dateView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        dateRow.addView(Tokens.action(this, "").apply {
            text = "التاريخ"
            setOnClickListener { if (editable) pickDate() }
        })
        root.addView(dateRow)

        // **الحساب قبل وبعد العملية وانت بتكتب** (قرار مينا ١٠ ديسمبر ١٧:٣٣): «السند مش بيبان
        // ليه فيه حساب قبل وبعد العملية أثناء كتابة العملية». الرصيد من `partyById`، والأثر من
        // `voucherEffect` — نفس اللي سلسلة الحساب بتحسبه، مش حساب تاني هنا.
        balanceView = TextView(this).apply {
            textSize = 14f
            setTextColor(Tokens.textSecondary)
            setPadding(0, dp(8), 0, 0)
        }
        root.addView(balanceView)

        // **طباعة السند**: نفس قالب الفاتورة (لوجو · اسم المحل · العنوان والتليفون · التوقيع).
        if (voucherId != null) {
            root.addView(Tokens.action(this, "طباعة السند").apply { setOnClickListener { printVoucher() } })
        }
        if (editable) {
            root.addView(Tokens.action(this, "احفظ", primary = true).apply { setOnClickListener { save() } })
        }
        if (voucherId != null) {
            root.addView(Tokens.action(this, "ورقة A4").apply {
                setOnClickListener {
                    val id = voucherId ?: return@setOnClickListener
                    val v = runCatching { db.voucher(id) }.getOrNull() ?: return@setOnClickListener
                    val linked = v.invoiceId?.let { runCatching { db.invoiceNumber(it) }.getOrNull() }
                    // نفس سطور السند الحراري — الورقة الكبيرة من `Paper.voucherHtml`.
                    SheetAction.print(
                        this@VoucherActivity,
                        Paper.voucherHtml(v, PaperSettings.ctx(this@VoucherActivity), linked),
                        "voucher-" + v.number,
                    )
                }
            })
            root.addView(Tokens.action(this, "مشاركة السند PDF").apply {
                setOnClickListener {
                    val id = voucherId ?: return@setOnClickListener
                    val v = runCatching { db.voucher(id) }.getOrNull() ?: return@setOnClickListener
                    val linked = v.invoiceId?.let { runCatching { db.invoiceNumber(it) }.getOrNull() }
                    PdfShare.share(
                        this@VoucherActivity,
                        Paper.voucherHtml(v, PaperSettings.ctx(this@VoucherActivity), linked),
                        "سند-" + v.number,
                        "مشاركة السند",
                    )
                }
            })
            // **حذف السند مفتاح لوحده** (قرار مينا ١ يناير ٢٠٢٧) — التعديل مفتوح لصاحب الشغل،
            // والحذف بيمسح فلوس من حساب الطرف.
            if (StoreInfo.canDeleteVoucher(this)) {
                root.addView(Tokens.action(this, "").apply {
                    text = "احذف السند"
                    setOnClickListener { confirmDelete() }
                })
            }
        }
        // **سبب القفل مكتوب على الشاشة**: المستخدم يعرف ليه مفيش حفظ ولا حذف بدل ما يخمّن.
        if (voucherId != null && !editable) {
            root.addView(TextView(this).apply {
                text = StoreInfo.refusalFor(this@VoucherActivity, DocAction.VOUCHER_EDIT) ?: "السند ده للعرض بس."
                textSize = 13f
                setTextColor(Tokens.textMuted)
                setPadding(0, dp(10), 0, 0)
            })
        }
        voucherId?.let { vid -> ActivityLogView.build(this, vid)?.let { root.addView(it) } }
        setContentView(ScrollView(this).apply { addView(root) })
        paint()
        // الحالة الأولى قبل أي تحميل: التاريخ النهاردة، والحساب بيقول «اختار الطرف».
        updateDateLabel()
        refreshBalance()
    }

    private fun paint() {
        for (i in 0 until typeRow.childCount) {
            (typeRow.getChildAt(i) as Button).alpha = if (i == (if (partyType == "customer") 0 else 1)) 1f else 0.55f
        }
        for (i in 0 until dirRow.childCount) {
            (dirRow.getChildAt(i) as Button).alpha = if (i == (if (direction == "in") 0 else 1)) 1f else 0.55f
        }
    }

    private fun pickParty() {
        val input = Tokens.field(this).apply { hint = "ابحث بالاسم"; setText(partyName.text) }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        fun fill(q: String?) {
            list.removeAllViews()
            for (p in db.partiesPage(0, 20, partyType, q)) {
                list.addView(Tokens.action(this, "").apply {
                    text = "${p.name} — ${Tokens.money(p.balance)}"
                    textSize = 13f
                    setOnClickListener {
                        // **طرف تاني = فاتورة تانية**: ما ينفعش سند طرف يتربط بفاتورة غيره.
                        if (p.id != partyId) {
                            invoiceId = null
                            invoiceView.text = "مربوط بفاتورة: —"
                        }
                        partyId = p.id
                        partyName.setText(p.name)
                        refreshBalance()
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
        Tokens.dialog(this).setTitle("اختر الطرف")
            .setView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; addView(input); addView(scroll) })
            .setNegativeButton("إلغاء", null).show()
    }

    private fun pickInvoice() {
        // **فواتير الطرف بس**: القايمة كانت بتعرض كل فواتير البرنامج، فسند عميل كان بيتربط
        // بفاتورة شراء مورد — وباقي الفاتورة بيتخصم منه السند وحساب الطرف لأ.
        val pid = partyId
        if (pid.isNullOrBlank()) {
            Tokens.dialog(this)
                .setMessage("اختار الطرف الأول — السند بيتربط بفواتير الطرف ده بس.")
                .setPositiveButton("تمام", null).show()
            return
        }
        val input = Tokens.field(this).apply { hint = "رقم الفاتورة" }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        fun fill(q: String?) {
            list.removeAllViews()
            for (inv in db.pageInvoicesFiltered(0, 15, BackupStore.InvoiceFilter(query = q, partyId = pid))) {
                list.addView(Tokens.action(this, "").apply {
                    text = "${Tokens.ltr(inv.number)} · ${inv.partyName} · ${Tokens.money(inv.total)}"
                    textSize = 13f
                    setOnClickListener {
                        invoiceId = inv.id
                        invoiceView.text = "مربوط بفاتورة: ${Tokens.ltr(inv.number)}"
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
        Tokens.dialog(this).setTitle("اربط بفاتورة")
            .setView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; addView(input); addView(scroll) })
            .setNegativeButton("إلغاء", null).show()
    }

    /** تعبئة سند جديد من الفاتورة اللي جاي منها المستخدم. */
    private fun prefillFromInvoice() {
        try {
            intent.getStringExtra("party")?.let { id ->
                partyId = id
                partyName.setText(intent.getStringExtra("partyName") ?: "")
            }
            intent.getStringExtra("partyType")?.let { partyType = it }
            intent.getStringExtra("direction")?.let { direction = it }
            intent.getStringExtra("invoice")?.let { inv ->
                invoiceId = inv
                invoiceView.text = "مربوط بفاتورة: " + Tokens.ltr(db.invoiceNumber(inv) ?: inv)
            }
            paint()
            updateDateLabel()
            refreshBalance()
        } catch (ignored: Throwable) {
            // تعبئة اختيارية: أي حاجة ناقصة والمستخدم بيكمّل بإيده.
        }
    }

    private fun load(id: String) {
        val v = db.voucher(id) ?: return
        // **سند حد تاني؟** (٢ يناير ٢٠٢٧): المندوب بيشوف ويعدّل سنداته هو بس — نفس قاعدة
        // الفواتير بالحرف. قبل كده كان يقدر يفتح سند زميله بالمعرّف ويعدّله أو يمسحه،
        // ورصيد طرفه بيتغيّر من إيده.
        if (!StoreInfo.canSee(this, v.createdBy)) {
            Tokens.dialog(this)
                .setTitle("مش من شغلك")
                .setMessage("السند ده مش بتاعك — كل مندوب بيشوف سنداته هو.")
                .setPositiveButton("تمام") { _, _ -> finish() }
                .show()
            return
        }
        partyType = v.partyType
        direction = v.direction ?: (if (partyType == "supplier") "out" else "in")
        partyId = v.partyId
        partyName.setText(v.partyName)
        amount.setText(Tokens.editNumber(v.amount))
        method.setText(v.method ?: "نقدي")
        invoiceId = v.invoiceId
        // **التاريخ زي ما هو**: تعديل المبلغ ما بينقلش السند لليوم.
        createdAt = v.createdAt
        originalPartyId = v.partyId
        originalEffect = voucherEffect(v.partyType, v.direction, v.amount)
        updateDateLabel()
        val linked = v.invoiceId
        if (linked != null) invoiceView.text = "مربوط بفاتورة: " + Tokens.ltr(db.invoiceNumber(linked) ?: linked)
        paint()
        refreshBalance()
    }

    private fun draft() = BackupStore.VoucherDraft(
        partyType = partyType,
        partyId = partyId ?: "",
        amount = Tokens.parseNumber(amount.text) ?: 0.0,
        method = method.text.toString().trim().ifEmpty { "نقدي" },
        direction = direction,
        createdAt = createdAt,
        invoiceId = invoiceId,
    )

    private fun save() {
        if (saving) return
        // **حفظ سند موجود = تعديل** — الصلاحية بتتفحص عند الحفظ كمان، مش عند رسم الزرار بس.
        if (voucherId != null && !StoreInfo.canEditVoucher(this)) {
            Tokens.dialog(this)
                .setMessage(StoreInfo.refusalFor(this, DocAction.VOUCHER_EDIT))
                .setPositiveButton("تمام", null).show()
            return
        }
        val d = draft()
        if (d.partyId.isEmpty()) {
            Tokens.dialog(this).setMessage("اختار الطرف الأول").setPositiveButton("تمام", null).show()
            return
        }
        if (d.amount <= 0.0) {
            Tokens.dialog(this).setMessage("اكتب مبلغ أكبر من صفر").setPositiveButton("تمام", null).show()
            return
        }
        val id = voucherId
        val msg = if (id == null) {
            "هيتحفظ سند ${if (direction == "in") "قبض" else "صرف"} بمبلغ ${Tokens.money(d.amount)}"
        } else {
            "هيتعدّل السند بمبلغ ${Tokens.money(d.amount)}"
        }
        Tokens.dialog(this)
            .setMessage(msg)
            .setNegativeButton("رجوع", null)
            .setPositiveButton("احفظ") { _, _ ->
                saving = true
                // اسم الطرف بيتقرا هنا على خيط الواجهة، مش جوه الـThread.
                val partyLabel = partyName.text.toString().trim()
                val progress = android.app.ProgressDialog.show(this, "", "بيحفظ…", true, false)
                Thread {
                    val error = try {
                        if (id == null) {
                            db.saveVoucher(d, newId)
                        } else if (!db.updateVoucher(id, d)) {
                            // **مش بيسكت**: لو السند اتشال من شاشة تانية، الشاشة ما تقفلش كأنها حفظت.
                            throw IllegalStateException("السند مش موجود — يمكن اتشال من شاشة تانية.")
                        }
                        // **سطر واحد في سجل النشاط بعد نجاح الحفظ بس** — جوه `try` لوحده.
                        // **التعديل بس**: `saveVoucher` في المتجر بيكتب سطر «إنشاء · السند» بنفسه،
                        // فلو كتبناه هنا كمان السجل هيبقى فيه سطرين للحفظة الواحدة.
                        if (id != null) {
                            try {
                                val num = db.sql
                                    .query("SELECT COALESCE(number,'') FROM payments WHERE id = ? LIMIT 1", listOf(id))
                                    .firstOrNull()?.get(0) as? String ?: ""
                                val label = if (direction == "in") "سند قبض" else "سند صرف"
                                ActivityLogWrite.record(
                                    db,
                                    id,
                                    ActivityLogWrite.DOC_VOUCHER,
                                    "تعديل",
                                    label + (if (num.isBlank()) "" else " رقم " + num),
                                    Tokens.money(d.amount) + (if (partyLabel.isBlank()) "" else " — " + partyLabel),
                                )
                            } catch (ignored: Throwable) {}
                        }
                        null
                    } catch (e: Throwable) {
                        e
                    }
                    runOnUiThread {
                        progress.dismiss()
                        if (error == null) {
                            // **إعلان التخطي** بعد ما السند اتحفظ (المجانية بس).
                            AdsInterstitial.afterSave(this, adsScreen) { finish() }
                        } else {
                            saving = false
                            Tokens.dialog(this).setMessage("ماحفظتش: ${error.message}")
                                .setPositiveButton("تمام", null).show()
                        }
                    }
                }.start()
            }
            .show()
    }

    /** **تغيير نوع الطرف**: بيمسح الطرف والفاتورة المختارين — سند مورد بمعرّف عميل بيكسر الحساب. */
    private fun setPartyType(next: String) {
        if (next == partyType) return
        partyType = next
        partyId = null
        partyName.setText("")
        invoiceId = null
        invoiceView.text = "مربوط بفاتورة: —"
        paint()
        refreshBalance()
    }

    /** **سطر «قبل» و«بعد»** — بيتحدّث مع كل رقم بيتكتب، قبل الحفظ. */
    private fun refreshBalance() {
        if (!::balanceView.isInitialized) return
        val id = partyId
        if (id.isNullOrBlank()) {
            balanceView.text = "الحساب: اختار الطرف عشان يبان قبل وبعد."
            return
        }
        val row = try {
            db.partyById(id)
        } catch (e: Throwable) {
            null
        }
        if (row == null) {
            balanceView.text = "الحساب: مش قادر أقرا رصيد الطرف."
            return
        }
        val amountNow = Tokens.parseNumber(amount.text) ?: 0.0
        // لو بنعدّل سند موجود على نفس طرفه، رصيده المخزّن فيه أثر السند ده — بيتشال الأول.
        val before = if (voucherId != null && originalPartyId == id) row.balance - originalEffect else row.balance
        val after = before + voucherEffect(partyType, direction, amountNow)
        balanceView.text = "قبل السند: ${Tokens.money(before)}\nبعد السند: ${Tokens.money(after)}"
    }

    private fun updateDateLabel() {
        if (!::dateView.isInitialized) return
        dateView.text = "التاريخ: " + dateText(createdAt)
    }

    /** **اختيار التاريخ** — يوم من التقويم، والوقت اللي على السند بيفضل زي ما هو. */
    private fun pickDate() {
        val zone = BackupStore.CAIRO
        val now = try {
            java.time.Instant.parse(createdAt).atZone(zone)
        } catch (e: Throwable) {
            java.time.Instant.now().atZone(zone)
        }
        android.app.DatePickerDialog(
            this,
            { _, y, m, d ->
                val local = java.time.LocalDate.of(y, m + 1, d).atTime(now.toLocalTime())
                createdAt = local.atZone(zone).toInstant().toString()
                updateDateLabel()
            },
            now.year,
            now.monthValue - 1,
            now.dayOfMonth,
        ).show()
    }

    /** **السند على الطابعة مباشرة**: نفس أرقام الشاشة، ومن غير شاشة طباعة أندرويد. */
    private fun printVoucher() {
        val id = voucherId ?: return
        val v = try {
            db.voucher(id)
        } catch (e: Throwable) {
            null
        }
        if (v == null) {
            Tokens.dialog(this).setMessage("مش قادر يقرا السند").setPositiveButton("تمام", null).show()
            return
        }
        val linked = v.invoiceId?.let { runCatching { db.invoiceNumber(it) }.getOrNull() }
        PrintAction.print(
            this,
            Receipts.voucher(v, StoreInfo.name(this), StoreInfo.phone(this), linked, PrinterStore.config(this).logo),
        )
    }

    private fun confirmDelete() {
        val id = voucherId ?: return
        // **الحذف بيسأل قبل ما يمسح** — السند بيحرّك رصيد الطرف، والحذف مش بيتصلح لوحده.
        if (!StoreInfo.canDeleteVoucher(this)) {
            Tokens.dialog(this)
                .setMessage(StoreInfo.refusalFor(this, DocAction.VOUCHER_DELETE))
                .setPositiveButton("تمام", null).show()
            return
        }
        Tokens.dialog(this)
            .setMessage("هيتشال السند ويتعدّل رصيد الطرف. متأكد؟")
            .setNegativeButton("رجوع", null)
            .setPositiveButton("احذف") { _, _ ->
                // **رقم الحذف** (٢ يناير ٢٠٢٧): لو متسجل، الحذف بيطلبه الأول.
                PinStore.askDeletePin(this) {
                    val err = db.deleteVoucher(id)
                    if (err) finish()
                }
            }
            .show()
    }
}
