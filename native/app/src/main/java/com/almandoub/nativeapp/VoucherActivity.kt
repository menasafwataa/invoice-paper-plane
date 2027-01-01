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
    private lateinit var typeRow: LinearLayout
    private lateinit var dirRow: LinearLayout
    private var saving = false
    private val newId = java.util.UUID.randomUUID().toString()

    private val methods = listOf("نقدي", "إنستاباي", "محفظة", "تحويل", "شيك")

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        db = AndroidDb.get(this)
        voucherId = intent.getStringExtra("id")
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
            text = if (voucherId == null) "سند جديد" else "تعديل سند"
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
                setOnClickListener { partyType = key; paint() }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        root.addView(typeRow)

        // الاتجاه: قبض / صرف
        dirRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for ((key, label) in listOf("in" to "قبض", "out" to "صرف")) {
            dirRow.addView(Tokens.action(this, "").apply {
                text = label
                textSize = 13f
                setOnClickListener { direction = key; paint() }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        root.addView(dirRow)

        val partyRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        partyName = Tokens.field(this).apply { hint = "الطرف"; textSize = 14f }
        partyRow.addView(partyName, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        partyRow.addView(Tokens.action(this, "").apply {
            text = "اختر"
            setOnClickListener { pickParty() }
        })
        root.addView(partyRow)

        amount = Tokens.field(this).apply {
            hint = "المبلغ"
            textSize = 16f
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
        }
        root.addView(amount)

        root.addView(TextView(this).apply { text = "الطريقة"; textSize = 13f; setPadding(0, dp(8), 0, 0) })
        method = Tokens.field(this).apply { textSize = 14f; setText("نقدي") }
        root.addView(method)
        val methodRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (m in methods) {
            methodRow.addView(Tokens.action(this, "").apply {
                text = m
                textSize = 10f
                setOnClickListener { method.setText(m) }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        }
        root.addView(methodRow)

        val invRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        invoiceView = TextView(this).apply { text = "مربوط بفاتورة: —"; textSize = 14f }
        invRow.addView(invoiceView, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        invRow.addView(Tokens.action(this, "").apply {
            text = "اختر"
            setOnClickListener { pickInvoice() }
        })
        root.addView(invRow)

        // **طباعة السند**: نفس قالب الفاتورة (لوجو · اسم المحل · العنوان والتليفون · التوقيع).
        if (voucherId != null) {
            root.addView(Tokens.action(this, "طباعة السند").apply { setOnClickListener { printVoucher() } })
        }
        root.addView(Tokens.action(this, "احفظ", primary = true).apply { setOnClickListener { save() } })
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
            root.addView(Tokens.action(this, "").apply {
                text = "احذف السند"
                setOnClickListener { confirmDelete() }
            })
        }
        voucherId?.let { vid -> ActivityLogView.build(this, vid)?.let { root.addView(it) } }
        setContentView(ScrollView(this).apply { addView(root) })
        paint()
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
        fill(null)
        Tokens.dialog(this).setTitle("اختر الطرف")
            .setView(LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; addView(input); addView(scroll) })
            .setNegativeButton("إلغاء", null).show()
    }

    private fun pickInvoice() {
        val input = Tokens.field(this).apply { hint = "رقم الفاتورة" }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        fun fill(q: String?) {
            list.removeAllViews()
            for (inv in db.pageInvoices(0, 15, q)) {
                list.addView(Tokens.action(this, "").apply {
                    text = "${Tokens.ltr(inv.number)} · ${inv.partyName} · ${Tokens.money(inv.total)}"
                    textSize = 13f
                    setOnClickListener {
                        invoiceId = inv.id
                        partyId = partyId ?: null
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
        } catch (ignored: Throwable) {
            // تعبئة اختيارية: أي حاجة ناقصة والمستخدم بيكمّل بإيده.
        }
    }

    private fun load(id: String) {
        val v = db.voucher(id) ?: return
        partyType = v.partyType
        direction = v.direction ?: (if (partyType == "supplier") "out" else "in")
        partyId = v.partyId
        partyName.setText(v.partyName)
        amount.setText(Tokens.editNumber(v.amount))
        method.setText(v.method ?: "نقدي")
        invoiceId = v.invoiceId
        val linked = v.invoiceId
        if (linked != null) invoiceView.text = "مربوط بفاتورة: " + Tokens.ltr(db.invoiceNumber(linked) ?: linked)
        paint()
    }

    private fun draft() = BackupStore.VoucherDraft(
        partyType = partyType,
        partyId = partyId ?: "",
        amount = Tokens.parseNumber(amount.text) ?: 0.0,
        method = method.text.toString().trim().ifEmpty { "نقدي" },
        direction = direction,
        createdAt = java.time.Instant.now().toString(),
        invoiceId = invoiceId,
    )

    /** حفظ سند بلا طرف — نفس المسار، بس من غير سؤال الطرف. */
    private fun saveWithoutParty(d: BackupStore.VoucherDraft) {
        if (saving) return
        saving = true
        try {
            val id = voucherId
            if (id == null) db.saveVoucher(d, newId) else db.updateVoucher(id, d)
            finish()
        } catch (e: Throwable) {
            saving = false
            Tokens.dialog(this)
                .setMessage("ماحفظتش: " + (e.message ?: e.javaClass.simpleName))
                .setPositiveButton("تمام", null)
                .show()
        }
    }

    private fun save() {
        if (saving) return
        val d = draft()
        if (d.partyId.isEmpty()) {
            // **سند بدون طرف** (زي الويب): بيتسجل، والمبلغ مش بيتحسب على رصيد حد — بس بتأكيد
            // واضح، عشان ما يبقاش سند ضايع بالغلط.
            Tokens.dialog(this)
                .setTitle("سند بدون طرف")
                .setMessage("السند ده مش مربوط بأي عميل أو مورد — المبلغ مش هيتحسب على رصيد حد. تحفظ؟")
                .setNegativeButton("رجوع", null)
                .setPositiveButton("احفظ") { _, _ -> saveWithoutParty(d) }
                .show()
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
                val progress = android.app.ProgressDialog.show(this, "", "بيحفظ…", true, false)
                Thread {
                    val error = try {
                        if (id == null) db.saveVoucher(d, newId) else db.updateVoucher(id, d)
                        null
                    } catch (e: Throwable) {
                        e
                    }
                    runOnUiThread {
                        progress.dismiss()
                        if (error == null) finish() else {
                            saving = false
                            Tokens.dialog(this).setMessage("ماحفظتش: ${error.message}")
                                .setPositiveButton("تمام", null).show()
                        }
                    }
                }.start()
            }
            .show()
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
        Tokens.dialog(this)
            .setMessage("هيتشال السند ويتعدّل رصيد الطرف. متأكد؟")
            .setNegativeButton("رجوع", null)
            .setPositiveButton("احذف") { _, _ ->
                val err = db.deleteVoucher(id)
                if (err) finish()
            }
            .show()
    }
}
