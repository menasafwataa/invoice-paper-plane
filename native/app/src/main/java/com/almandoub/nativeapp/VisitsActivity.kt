package com.almandoub.nativeapp

import android.app.DatePickerDialog
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.time.Instant
import java.time.LocalDate

/**
 * **الزيارات**: تسجيل زيارة لعميل (التاريخ · الملاحظات · الهدف · الموقع لو متاح)،
 * وقايمة بفلترة بالعميل والمندوب والتاريخ — الأحدث الأول.
 */
class VisitsActivity : ChildActivity() {

    companion object {
        /** **وقت الزيارة بتوقيت القاهرة**: اليوم المختار مع ساعة القاهرة، و`cairo_day` يفضل هو. */
        fun visitInstant(day: String, nowCairo: java.time.ZonedDateTime = java.time.ZonedDateTime.now(BackupStore.CAIRO)): String =
            try {
                LocalDate.parse(day).atTime(nowCairo.toLocalTime().withNano(0))
                    .atZone(BackupStore.CAIRO).toInstant().toString()
            } catch (e: Exception) {
                nowCairo.toInstant().toString()
            }
    }

    private lateinit var store: VisitStore
    private lateinit var listBox: LinearLayout
    private lateinit var header: TextView
    private var customerFilter: String? = null
    private var fromFilter: String? = null
    private var toFilter: String? = null
    private var byFilter: String? = null
    private var query: String? = null
    private var shown = 0
    private val pageSize = 30
    private var exhausted = false

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        // **بوابة الدور**: الشاشة دي للي معاه المفتاح بس.
        if (StoreInfo.blocked(this, "visits", "الزيارات")) return
        // **«زيارات اليوم»**: نفس الشاشة بفلتر النهاردة — اليوم بتوقيت القاهرة، و«مسح الفلاتر» بيرجّعها لكل الزيارات.
        if (intent?.getBooleanExtra("today", false) == true) {
            val today = LocalDate.now(BackupStore.CAIRO).toString()
            fromFilter = today
            toFilter = today
        }
        try {
            buildUi()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    override fun onResume() {
        super.onResume()
        if (::store.isInitialized) refresh()
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val db = AndroidDb.get(this)
        store = VisitStore(db.sql, db)
        val scroll = ScrollView(this)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setBackgroundColor(Tokens.bg)
            setPadding(dp(12), dp(10), dp(12), dp(28))
        }
        root.addView(TextView(this).apply {
            text = "الزيارات"
            textSize = Tokens.title
            setTypeface(Fonts.weight(this@VisitsActivity, Fonts.BOLD))
            setTextColor(Tokens.textPrimary)
        })
        header = TextView(this).apply {
            textSize = Tokens.caption
            setTextColor(Tokens.textMuted)
        }
        root.addView(header)
        root.addView(Tokens.action(this, "+ زيارة جديدة", primary = true).apply {
            setOnClickListener { edit(null) }
        })
        // **بحث الزيارات**: العميل · الملاحظة · الهدف.
        val search = Tokens.field(this).apply {
            hint = "ابحث باسم العميل أو الملاحظة أو الهدف"
            textSize = 14f
            setPadding(dp(14), dp(8), dp(14), dp(8))
        }
        root.addView(search)
        search.addTextChangedListener(object : android.text.TextWatcher {
            private var last = 0L
            override fun afterTextChanged(s: android.text.Editable?) {
                val now = android.os.SystemClock.uptimeMillis(); last = now
                search.postDelayed({
                    if (last == now) {
                        query = s?.toString()?.trim()?.ifEmpty { null }
                        refresh()
                    }
                }, 250)
            }
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })

        // الفلاتر: العميل · من تاريخ · لتاريخ · مسح
        val filters = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        filters.addView(Tokens.action(this, "العميل").apply {
            setOnClickListener { pickCustomer { id, name -> customerFilter = id; header.text = "الزيارات · $name"; refresh() } }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(4) })
        filters.addView(Tokens.action(this, "من").apply {
            setOnClickListener { pickDate(fromFilter) { fromFilter = it; refresh() } }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(4) })
        filters.addView(Tokens.action(this, "لـ").apply {
            setOnClickListener { pickDate(toFilter) { toFilter = it; refresh() } }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(4) })
        // **فلتر المندوب بيظهر بس لما يبقى فيه مناديب**: زرار بيدّي «مفيش مناديب مسجلين»
        // زرار ميت — الشاشة بتشيله بدل ما تعرضه.
        val knownMembers = try { AndroidDb.get(this).members() } catch (e: Throwable) { emptyList() }
        if (knownMembers.isNotEmpty()) {
            filters.addView(Tokens.action(this, "المندوب").apply {
                setOnClickListener {
                    Tokens.dialog(this@VisitsActivity).setTitle("المندوب")
                        .setItems(knownMembers.map { it.name }.toTypedArray()) { _, which ->
                            byFilter = knownMembers[which].name
                            refresh()
                        }.show()
                }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(4) })
        }
        filters.addView(Tokens.action(this, "مسح").apply {
            setOnClickListener { customerFilter = null; fromFilter = null; toFilter = null; byFilter = null; refresh() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(filters)

        listBox = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(listBox)
        scroll.addView(root)
        setContentView(scroll)
        refresh()
    }

    private fun refresh() {
        shown = 0
        exhausted = false
        listBox.removeAllViews()
        val total = store.count(customerFilter, byFilter, fromFilter, toFilter, query)
        header.text = "الزيارات · $total" +
            (if (byFilter != null) " · " + byFilter else "") +
            (if (fromFilter != null || toFilter != null) " · " + (fromFilter?.let { dateText(it) } ?: "…") + " إلى " + (toFilter?.let { dateText(it) } ?: "…") else "")
        loadMore()
    }

    private fun loadMore() {
        if (exhausted) return
        val rows = store.page(customerFilter, byFilter, fromFilter, toFilter, query, shown, pageSize)
        for (v in rows) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = Tokens.tile(this@VisitsActivity)
                setPadding(dp(12), dp(9), dp(12), dp(9))
                setOnClickListener { edit(v) }
            }
            val head = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                gravity = Gravity.CENTER_VERTICAL
            }
            head.addView(TextView(this@VisitsActivity).apply {
                text = v.customerName.ifBlank { "بدون اسم" }
                textSize = 15f
                setTypeface(Fonts.weight(this@VisitsActivity, Fonts.BOLD))
                setTextColor(Tokens.textPrimary)
                maxLines = 2
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            head.addView(TextView(this@VisitsActivity).apply {
                text = Tokens.ltr(v.day.ifBlank { v.visitedAt.take(10) })
                textSize = Tokens.caption
                setTextColor(Tokens.textMuted)
            })
            card.addView(head)
            val purpose = v.purpose.orEmpty()
            val note = v.note.orEmpty()
            if (purpose.isNotBlank() || note.isNotBlank() || v.hasLocation) {
                card.addView(TextView(this@VisitsActivity).apply {
                    text = listOfNotNull(
                        purpose.ifBlank { null }?.let { "الهدف: $it" },
                        note.ifBlank { null },
                        if (v.hasLocation) "الموقع مسجّل" else null,
                    ).joinToString(" · ")
                    textSize = Tokens.small
                    setTextColor(Tokens.textSecondary)
                })
            }
            listBox.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(5) })
        }
        shown += rows.size
        // **حالة فاضية**: «مفيش بيانات في الفترة» بدل قايمة بيضا ساكتة.
        if (rows.isEmpty() && shown == 0) {
            listBox.addView(TextView(this).apply {
                text = "مفيش بيانات في الفترة"
                textSize = Tokens.body
                setTextColor(Tokens.textSecondary)
                setPadding(dp(6), dp(12), dp(6), dp(12))
            })
        }
        if (rows.size < pageSize) exhausted = true
        if (!exhausted) {
            listBox.addView(Tokens.action(this, "المزيد").apply {
                setOnClickListener {
                    listBox.removeView(this)
                    loadMore()
                }
            })
        }
    }

    private fun pickCustomer(onPick: (String?, String) -> Unit) {
        val customers = AndroidDb.get(this).partiesPage(0, 500, "customer")
        if (customers.isEmpty()) return
        Tokens.dialog(this).setTitle("العميل")
            .setItems(customers.map { it.name }.toTypedArray()) { _, which ->
                val c = customers[which]
                onPick(c.id, c.name)
            }.show()
    }

    private fun pickDate(current: String?, onPick: (String) -> Unit) {
        val base = try {
            LocalDate.parse(current ?: LocalDate.now(BackupStore.CAIRO).toString())
        } catch (e: Exception) {
            LocalDate.now(BackupStore.CAIRO)
        }
        DatePickerDialog(
            Tokens.dialogContext(this),
            { _, y, m, d -> onPick(String.format("%04d-%02d-%02d", y, m + 1, d)) },
            base.year, base.monthValue - 1, base.dayOfMonth,
        ).show()
    }

    private fun edit(existing: VisitStore.Visit?) {
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(8), dp(16), dp(8))
        }
        val customers = AndroidDb.get(this).partiesPage(0, 500, "customer")
        var index = customers.indexOfFirst { it.id == existing?.customerId }.let { if (it < 0) 0 else it }
        if (customers.isEmpty()) {
            toast("ضيف عميل الأول")
            return
        }
        val customerBtn = Tokens.action(this, customers.getOrNull(index)?.name ?: "اختار العميل").apply {
            setOnClickListener {
                Tokens.dialog(this@VisitsActivity).setTitle("العميل")
                    .setItems(customers.map { it.name }.toTypedArray()) { _, which ->
                        index = which
                        text = customers[which].name
                    }.show()
            }
        }
        form.addView(customerBtn)

        var day = existing?.day?.takeIf { it.isNotBlank() } ?: LocalDate.now(BackupStore.CAIRO).toString()
        val dayBtn = Tokens.action(this, "التاريخ · " + Tokens.ltr(day)).apply {
            setOnClickListener {
                pickDate(day) { picked ->
                    day = picked
                    text = "التاريخ · " + Tokens.ltr(day)
                }
            }
        }
        form.addView(dayBtn)

        val purpose = Tokens.field(this, "الهدف (تحصيل · متابعة · تعريف)").apply { setText(existing?.purpose ?: "") }
        form.addView(purpose)
        val note = Tokens.field(this, "ملاحظات").apply { setText(existing?.note ?: "") }
        form.addView(note)

        val dialog = Tokens.dialog(this)
            .setTitle(if (existing == null) "زيارة جديدة" else "تعديل الزيارة")
            .setView(ScrollView(this).apply { addView(form) })
            .setPositiveButton("حفظ", null)
            .setNegativeButton("إلغاء", null)
            .setNeutralButton(if (existing == null) "" else "حذف", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val c = customers.getOrNull(index) ?: return@setOnClickListener
                // **الوقت الحقيقي للزيارة بتوقيت القاهرة**: اليوم المختار مع ساعة القاهرة،
                // فيفضل `cairo_day` هو اليوم المختار حتى بعد نص الليل (UTC كان بيرجّعه بكره).
                val at = visitInstant(day)
                val draft = VisitStore.Draft(
                    customerId = c.id,
                    customerName = c.name,
                    note = note.text?.toString()?.trim()?.ifBlank { null },
                    purpose = purpose.text?.toString()?.trim()?.ifBlank { null },
                    visitedAt = at,
                    lat = existing?.lat,
                    lon = existing?.lon,
                    by = existing?.by,
                )
                val err = if (existing == null) store.save(draft) else store.update(existing.id, draft)
                if (err != null) {
                    toast(err)
                    return@setOnClickListener
                }
                dialog.dismiss()
                refresh()
            }
            val neutral = dialog.getButton(android.app.AlertDialog.BUTTON_NEUTRAL)
            neutral.visibility = if (existing == null) View.GONE else View.VISIBLE
            neutral.setOnClickListener {
                if (existing != null && store.delete(existing.id)) {
                    toast("اتشالت الزيارة")
                    dialog.dismiss()
                    refresh()
                }
            }
        }
        dialog.show()
    }

    private fun toast(text: String) {
        android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show()
    }
}
