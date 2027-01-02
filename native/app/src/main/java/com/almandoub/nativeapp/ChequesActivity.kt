package com.almandoub.nativeapp

import android.app.DatePickerDialog
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.ArrayAdapter
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.TextView
import java.time.LocalDate

/**
 * **الشيكات**: قايمة الأحدث الأول، معلّقة فوق ومتأخرة قبل المستحقة، مع إضافة وتعديل وحالة
 * (معلّق · محصّل · مرتجع · ملغي) وتحويل الشيك لسند قبض لما يتحصّل.
 *
 * القاعدة اللي الشاشة بتحرسها: الشيك المعلّق مش فلوس — الرصيد بيتحرك في التحصيل بس،
 * والارتجاع بيرجّع الرصيد زي ما كان (كله في `ChequeStore`، والشاشة بتعرض).
 */
class ChequesActivity : ChildActivity() {

    private lateinit var store: ChequeStore
    private lateinit var list: ListView
    private lateinit var adapter: ArrayAdapter<String>
    private lateinit var header: TextView

    private val lines = ArrayList<String>()
    private val ids = ArrayList<String>()
    private val kinds = ArrayList<String>()
    private var filter: String? = null

    /** صف تابات الحالة — بنعيد بناءه عشان المختار يبان. */
    private var chipsRow: LinearLayout? = null
    private val pageSize = 50
    private var loading = false
    private var exhausted = false
    private var firstResume = true
    private var generation = 0
    private lateinit var moreBtn: android.widget.Button

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        // **البوابة الأول** (قرار مينا، ١ يناير ٢٠٢٧): «الشيكات» مدفوعة + صلاحية «الشيكات»، زي
        // البرنامج القديم بالحرف. قبل أي قراءة من القاعدة، فالشاشة ما بتلمسش بيانات لغير المدفوع.
        // **بعد ما يقفل الرسالة** — قبل كده كانت `finish()` بتقفل النافذة معاها فيبان كأن
        // الزرار مابيفتحش حاجة خالص.
        if (!PaidGate.check(this, PaidFeature.CHEQUES) { finish() }) return
        // **بوابة الدور**: الشاشة دي للي معاه المفتاح بس.
        if (StoreInfo.blocked(this, "cheques", "الشيكات")) return
        try {
            buildUi()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    override fun onResume() {
        super.onResume()
        if (firstResume) {
            firstResume = false
            return
        }
        if (::adapter.isInitialized) reset()
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val db = AndroidDb.get(this)
        store = ChequeStore(db.sql, db)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setBackgroundColor(Tokens.bg)
        }
        header = TextView(this).apply {
            text = "الشيكات"
            textSize = Tokens.label
            setTextColor(Tokens.textMuted)
            setPadding(dp(16), dp(10), dp(16), dp(6))
        }
        root.addView(header)

        // **ملخّص الأرقام فوق**: المعلّق · المتأخر · محصّل الشهر ده
        val stats = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(12), 0, dp(12), dp(6))
        }
        root.addView(stats)

        root.addView(Tokens.action(this, "+ شيك جديد", primary = true).apply {
            setOnClickListener { edit(null) }
        }.also { it.setPadding(dp(12), dp(6), dp(12), dp(6)) })

        // فلاتر الحالة
        val chips = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(8), dp(4), dp(8), dp(4))
        }
        chipsRow = chips
        paintChips()
        root.addView(chips)

        list = ListView(this).apply { setBackgroundColor(android.graphics.Color.TRANSPARENT); divider = null; dividerHeight = 0 }
        list.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        list.setPadding(dp(8), 0, dp(8), dp(24))
        list.clipToPadding = false

        adapter = object : ArrayAdapter<String>(this, android.R.layout.simple_list_item_2, android.R.id.text1, lines) {
            override fun getView(position: Int, convertView: View?, parent: ViewGroup): View {
                val parts = lines[position].split("\u0001")
                if (kinds[position] == "head") {
                    return TextView(this@ChequesActivity).apply {
                        text = parts[0]
                        textSize = Tokens.label
                        setTypeface(Fonts.weight(this@ChequesActivity, Fonts.BOLD))
                        setTextColor(Tokens.textMuted)
                        setPadding(dp(6), dp(10), dp(6), dp(4))
                    }
                }
                val card = LinearLayout(this@ChequesActivity).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    gravity = Gravity.CENTER_VERTICAL
                }
                Tokens.cardify(card)
                val right = LinearLayout(this@ChequesActivity).apply { orientation = LinearLayout.VERTICAL }
                right.addView(TextView(this@ChequesActivity).apply {
                    text = parts.getOrNull(1).orEmpty().ifBlank { "بدون اسم" }
                    textSize = 15f
                    setTextColor(Tokens.textPrimary)
                    setTypeface(Fonts.weight(this@ChequesActivity, Fonts.BOLD))
                    maxLines = 1
                    ellipsize = android.text.TextUtils.TruncateAt.END
                })
                val meta = LinearLayout(this@ChequesActivity).apply {
                    orientation = LinearLayout.HORIZONTAL
                    layoutDirection = View.LAYOUT_DIRECTION_RTL
                    gravity = Gravity.START
                    setPadding(0, dp(4), 0, 0)
                }
                meta.addView(Tokens.pill(this@ChequesActivity, parts.getOrNull(3).orEmpty(), statusColor(parts.getOrNull(4).orEmpty())))
                meta.addView(TextView(this@ChequesActivity).apply {
                    val num = parts.getOrNull(2).orEmpty()
                    val bank = parts.getOrNull(5).orEmpty()
                    val due = parts.getOrNull(6).orEmpty()
                    text = "  " + (if (num.isNotBlank()) "شيك " + Tokens.ltr(num) else "بدون رقم") +
                        (if (bank.isNotBlank()) " · " + bank else "") +
                        (if (due.isNotBlank()) " · " + Tokens.ltr(due) else "")
                    textSize = Tokens.caption
                    setTextColor(Tokens.textMuted)
                })
                right.addView(meta)
                val late = parts.getOrNull(7)?.toIntOrNull() ?: 0
                if (late > 0) right.addView(TextView(this@ChequesActivity).apply {
                    text = "متأخر $late يوم"
                    textSize = Tokens.caption
                    setTextColor(Tokens.negativeDark)
                    setTypeface(Fonts.weight(this@ChequesActivity, Fonts.BOLD))
                })
                card.addView(right, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                card.addView(TextView(this@ChequesActivity).apply {
                    text = Tokens.money(Tokens.parseNumber(parts.getOrNull(8)) ?: 0.0)
                    textSize = Tokens.statNumber
                    setTextColor(Tokens.textPrimary)
                    setTypeface(Fonts.weight(this@ChequesActivity, Fonts.BLACK))
                    gravity = Gravity.END
                })
                return LinearLayout(this@ChequesActivity).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(dp(8), dp(3), dp(8), dp(3))
                    addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
                }
            }
        }
        list.adapter = adapter
        list.setOnItemClickListener { _, _, position, _ ->
            if (kinds.getOrNull(position) != "row") return@setOnItemClickListener
            val id = ids.getOrNull(position) ?: return@setOnItemClickListener
            openSheet(id)
        }
        list.setOnScrollListener(object : android.widget.AbsListView.OnScrollListener {
            override fun onScrollStateChanged(view: android.widget.AbsListView?, state: Int) {}
            override fun onScroll(view: android.widget.AbsListView?, first: Int, visible: Int, total: Int) {
                if (!loading && !exhausted && first + visible >= total - 4) load()
            }
        })
        root.addView(list)
        // **«المزيد» بدل تحميل الكل**: القايمة بتنزل ٥٠ صف، والدوسة بتجيب اللي بعدهم.
        moreBtn = Tokens.action(this, "المزيد")
        moreBtn.visibility = View.GONE
        moreBtn.setOnClickListener { load() }
        root.addView(moreBtn)
        setContentView(root)
        reset()
        // الملخّص بيتحسب في الخلفية — الشاشة ما تستناش الأرقام.
        Thread {
            val s = store.summary()
            runOnUiThread {
                stats.removeAllViews()
                for ((label, value, tone) in listOf(
                    Triple("معلّق", s.pending, Tokens.textPrimary),
                    Triple("متأخر", s.overdue, if (s.overdue > 0) Tokens.negativeDark else Tokens.textMuted),
                    Triple("محصّل الشهر", s.collectedThisMonth, Tokens.positive),
                )) {
                    stats.addView(LinearLayout(this).apply {
                        orientation = LinearLayout.VERTICAL
                        gravity = Gravity.CENTER
                        addView(Tokens.labelView(this@ChequesActivity, label))
                        addView(Tokens.numberView(this@ChequesActivity, Tokens.money(value), Tokens.statNumber, tone))
                    }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
                }
            }
        }.start()
    }

    /** **التاب المختار بيبان** (٢ يناير ٢٠٢٧): كل الأزرار كانت بنفس الشكل، فالمستخدم ما يعرفش
     *  هو بيفلتر على إيه. المختار بقى تركواز مليان، والباقي إطار. */
    private fun paintChips() {
        val row = chipsRow ?: return
        row.removeAllViews()
        for ((key, label) in listOf(
            null to "الكل", ChequeStore.PENDING to "معلّق", ChequeStore.COLLECTED to "محصّل",
            ChequeStore.RETURNED to "مرتجع", ChequeStore.CANCELLED to "ملغي",
        )) {
            val b = Tokens.action(this, label, primary = key == filter).apply {
                textSize = Tokens.small
                setOnClickListener {
                    if (filter == key) return@setOnClickListener
                    filter = key
                    paintChips()
                    reset()
                }
            }
            row.addView(b, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(2); marginEnd = dp(2) })
        }
    }

    private fun statusColor(status: String): Int = when (status) {
        ChequeStore.COLLECTED -> Tokens.positive
        ChequeStore.RETURNED -> Tokens.negativeDark
        ChequeStore.CANCELLED -> Tokens.textMuted
        else -> Tokens.warningDark
    }

    private fun reset() {
        generation++
        lines.clear(); ids.clear(); kinds.clear()
        adapter.notifyDataSetChanged()
        exhausted = false
        loading = false
        val started = SystemClock.uptimeMillis()
        Thread {
            val total = store.count(filter)
            val s = store.summary()
            runOnUiThread {
                header.text = "الشيكات · $total" +
                    (if (s.overdueCount > 0) " · ${s.overdueCount} متأخر" else "") +
                    " · " + (SystemClock.uptimeMillis() - started) + " مللي"
            }
        }.start()
        load()
    }

    private fun load() {
        if (loading || exhausted) return
        loading = true
        val offset = ids.size
        val gen = generation
        val f = filter
        Thread {
            val rows = store.page(f, null, offset, pageSize)
            runOnUiThread {
                if (gen != generation) return@runOnUiThread
                var lastGroup: String? = null
                for (c in rows) {
                    if (c.status != lastGroup) {
                        lines.add(groupTitle(c.status)); ids.add(""); kinds.add("head")
                        lastGroup = c.status
                    }
                    lines.add(
                        listOf(
                            c.id, c.customerName, c.number ?: "", c.statusLabel, c.status, c.bank ?: "",
                            c.dueDate, c.daysLate.toString(), c.amount.toString(),
                        ).joinToString("\u0001")
                    )
                    ids.add(c.id)
                    kinds.add("row")
                }
                // **حالة فاضية**: نص بدل قايمة بيضا ساكتة — نفس كلام باقي الشاشات.
                if (rows.isEmpty() && offset == 0) {
                    lines.add("مفيش بيانات في الفترة")
                    ids.add("")
                    kinds.add("head")
                }
                if (rows.size < pageSize) exhausted = true
                adapter.notifyDataSetChanged()
                loading = false
                moreBtn.visibility = if (exhausted) View.GONE else View.VISIBLE
            }
        }.start()
    }

    private fun groupTitle(status: String): String = when (status) {
        ChequeStore.COLLECTED -> "محصّلة"
        ChequeStore.RETURNED -> "مرتجعة"
        ChequeStore.CANCELLED -> "ملغية"
        else -> "تحت التحصيل"
    }

    // ===================== شيت الشيك =====================

    private fun edit(id: String?) {
        val existing = id?.let { store.get(it) }
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(8), dp(16), dp(8))
        }
        val customers = AndroidDb.get(this).partiesPage(0, 500, "customer")
        val customerNames = customers.map { it.name }.toTypedArray()
        var customerIndex = customers.indexOfFirst { it.id == existing?.customerId }.let { if (it < 0) 0 else it }

        val customerBtn = Tokens.action(this, existing?.customerName?.ifBlank { "اختار العميل" } ?: "اختار العميل").apply {
            setOnClickListener {
                if (customerNames.isEmpty()) return@setOnClickListener
                Tokens.dialog(this@ChequesActivity)
                    .setTitle("العميل")
                    .setItems(customerNames) { _, which ->
                        customerIndex = which
                        text = customerNames[which]
                    }
                    .show()
            }
        }
        form.addView(customerBtn)

        val amount = Tokens.field(this, "المبلغ", android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL)
            .apply { setText(existing?.amount?.let { if (it == 0.0) "" else it.toString() } ?: "") }
        form.addView(amount)

        val number = Tokens.field(this, "رقم الشيك", android.text.InputType.TYPE_CLASS_NUMBER).apply { setText(existing?.number ?: "") }
        form.addView(number)

        val bank = Tokens.field(this, "البنك").apply { setText(existing?.bank ?: "") }
        form.addView(bank)

        // **تاريخ الاستحقاق بيوم القاهرة** (ob-111): `LocalDate.now()` كانت بتاخد منطقة الجهاز.
        var due = existing?.dueDate ?: LocalDate.now(BackupStore.CAIRO).toString()
        val dueBtn = Tokens.action(this, "الاستحقاق · " + Tokens.ltr(due)).apply {
            setOnClickListener {
                val parts = due.split("-")
                val d = DatePickerDialog(
                    Tokens.dialogContext(this@ChequesActivity),
                    { _, y, m, day ->
                        due = String.format("%04d-%02d-%02d", y, m + 1, day)
                        text = "الاستحقاق · " + Tokens.ltr(due)
                    },
                    parts.getOrNull(0)?.toIntOrNull() ?: 2027,
                    (parts.getOrNull(1)?.toIntOrNull() ?: 1) - 1,
                    parts.getOrNull(2)?.toIntOrNull() ?: 1,
                )
                d.show()
            }
        }
        form.addView(dueBtn)

        val notes = Tokens.field(this, "ملاحظات").apply { setText(existing?.notes ?: "") }
        form.addView(notes)

        val dialog = Tokens.dialog(this)
            .setTitle(if (existing == null) "شيك جديد" else "تفاصيل الشيك")
            .setView(android.widget.ScrollView(this).apply { addView(form) })
            .setPositiveButton("حفظ", null)
            .setNegativeButton("إلغاء", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val c = customers.getOrNull(customerIndex)
                val draft = ChequeStore.Draft(
                    customerId = c?.id ?: "",
                    customerName = c?.name ?: "",
                    amount = Tokens.parseNumber(amount.text) ?: 0.0,
                    number = number.text?.toString()?.trim()?.ifBlank { null },
                    bank = bank.text?.toString()?.trim()?.ifBlank { null },
                    dueDate = due,
                    notes = notes.text?.toString()?.trim()?.ifBlank { null },
                )
                val err = if (existing == null) store.save(draft) else store.save(draft, existing.id)
                if (err != null) {
                    toast(err)
                    return@setOnClickListener
                }
                dialog.dismiss()
                reset()
            }
        }
        dialog.show()
    }

    /** شيت التفاصيل: التحصيل · الارتجاع · الإلغاء · الحذف — كلها على الشاشة. */
    private fun openSheet(id: String) {
        val c = store.get(id) ?: return
        val items = ArrayList<String>()
        val actions = ArrayList<() -> Unit>()
        items.add("تعديل")
        actions.add { edit(id) }
        if (c.status == ChequeStore.PENDING || c.status == ChequeStore.RETURNED) {
            items.add("اتحصّل — يتعمل سند قبض")
            actions.add {
                val err = store.collect(id)
                // **سطر السجل هنا مش مكتوب بالقصد** (قرار الوالد، ٢ يناير ٢٠٢٧): التحصيل بيكتب
                // سند قبض، والمتجر بيسجّل «إنشاء · السند · رقم … · المبلغ» جوه `collect` نفسه.
                // سطر تاني من الشاشة = حركتين في السجل لحركة واحدة.
                if (err != null) toast(err) else { toast("اتحصل الشيك واتعمل سند قبض"); reset() }
            }
        }
        if (c.status != ChequeStore.RETURNED && c.status != ChequeStore.CANCELLED) {
            items.add("مرتجع — يتشال من حساب العميل")
            actions.add {
                val err = store.markReturned(id)
                if (err != null) toast(err) else { toast("اتسجل الشيك مرتجع، ورصيد العميل رجع زي ما كان"); reset() }
            }
        }
        if (c.status != ChequeStore.CANCELLED) {
            items.add("إلغاء الشيك")
            actions.add {
                val err = store.cancel(id)
                if (err != null) toast(err) else { toast("اتلغى الشيك"); reset() }
            }
        }
        items.add("حذف نهائي")
        actions.add {
            Tokens.dialog(this)
                .setTitle("حذف الشيك")
                .setMessage("هيتحذف الشيك نهائي. لو كان محصّل، التحصيل هيتشال من رصيد العميل كمان.")
                .setPositiveButton("حذف") { _, _ ->
                    val err = store.delete(id)
                    if (err != null) toast(err) else { toast("اتحذف الشيك"); reset() }
                }
                .setNegativeButton("إلغاء", null)
                .show()
        }
        Tokens.dialog(this)
            .setTitle(c.customerName + " · " + Tokens.money(c.amount))
            .setMessage(c.statusLabel + (if (c.daysLate > 0) " · متأخر ${c.daysLate} يوم" else ""))
            .setItems(items.toTypedArray()) { _, which -> actions[which]() }
            .setNegativeButton("رجوع", null)
            .show()
    }

    private fun toast(text: String) {
        android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show()
    }
}
