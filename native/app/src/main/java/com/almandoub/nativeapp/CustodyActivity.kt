package com.almandoub.nativeapp

import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.ScrollView
import android.widget.TextView

/**
 * **العهدة والسلف**: رصيد كل مندوب فوق (التسليم - التسويات)، وحركات العهدة تحت.
 *
 * الشاشة بتقرا من `CustodyStore`: الرصيد مجموع الحركات مش رقم مخزّن، وأي تسليم أو تسوية
 * بتتسجل على الجهاز في نفس اللحظة — أوفلاين بالكامل.
 */
class CustodyActivity : ChildActivity() {

    private lateinit var store: CustodyStore
    private lateinit var root: LinearLayout
    private lateinit var movements: LinearLayout
    private var memberFilter: String? = null
    private var query: String? = null
    private var shown = 0
    private val pageSize = 30
    private var exhausted = false

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        // **بوابة الدور**: الشاشة دي للي معاه المفتاح بس.
        if (StoreInfo.blocked(this, "cashbox", "الخزنة والعهد")) return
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
        store = CustodyStore(db.sql, db)
        val scroll = ScrollView(this)
        root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setBackgroundColor(Tokens.bg)
            setPadding(dp(12), dp(10), dp(12), dp(28))
        }
        root.addView(TextView(this).apply {
            text = "العهدة والسلف"
            textSize = Tokens.title
            setTypeface(Fonts.weight(this@CustodyActivity, Fonts.BOLD))
            setTextColor(Tokens.textPrimary)
        })
        root.addView(TextView(this).apply {
            text = "رصيد كل مندوب = اللي اتسلّمه ناقص اللي سدّده"
            textSize = Tokens.caption
            setTextColor(Tokens.textMuted)
        })
        // **`cashbox_move`**: الصرف والإيداع في الخزنة مفتاح لوحده — الشاشة تفتح، والحركة لأ.
        if (StoreInfo.can(this, "cashbox_move")) root.addView(Tokens.action(this, "+ تسليم / تسوية", primary = true).apply {
            setOnClickListener { editMovement(null) }
        })
        // **بحث العهدة**: اسم المندوب · المبلغ · الملاحظة · التاريخ.
        val search = Tokens.field(this).apply {
            hint = "ابحث باسم المندوب أو المبلغ أو الملاحظة أو التاريخ"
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
        movements = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(movements)
        scroll.addView(root)
        setContentView(scroll)
        refresh()
    }

    private fun refresh() {
        shown = 0
        exhausted = false
        movements.removeAllViews()
        val balances = store.balances()
        val total = store.totalDue()

        // **مفيش مناديب**: الشاشة بتقول الحقيقة بدل ما تعرض «إجمالي العهدة 0.00» — الصفر
        // بيوهم إن فيه مناديب ورصيدهم صفر، والحقيقة إن مفيش مندوب مسجل أصلًا.
        val hasMembers = try { AndroidDb.get(this).members().isNotEmpty() } catch (e: Throwable) { balances.isNotEmpty() }
        // الشرط كامل: مفيش مناديب **ومفيش حركات** — لو فيه حركات قديمة بتتفرّج زي ما هي.
        val anyMovements = try { store.count(memberFilter, query) } catch (e: Throwable) { 0 }
        if (!hasMembers && balances.isEmpty() && anyMovements == 0) {
            movements.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = Tokens.tile(this@CustodyActivity)
                setPadding(dp(12), dp(14), dp(12), dp(14))
                addView(TextView(this@CustodyActivity).apply {
                    text = "مفيش مناديب مسجلين. سجّل المندوبين من الإعدادات."
                    textSize = Tokens.body
                    setTextColor(Tokens.textSecondary)
                })
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) })
            return
        }

        // **رقم واحد كبير فوق**: إجمالي العهدة في ذمم المناديب
        movements.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Tokens.tile(this@CustodyActivity)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            addView(Tokens.labelView(this@CustodyActivity, "إجمالي العهدة في ذمم المناديب"))
            addView(Tokens.numberView(this@CustodyActivity, Tokens.money(total), Tokens.screenNumber, Tokens.textPrimary))
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) })

        // كارت لكل مندوب — دوسة تفتح حركاته
        for (b in balances) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = Tokens.tile(this@CustodyActivity)
                setPadding(dp(12), dp(10), dp(12), dp(10))
                setOnClickListener {
                    memberFilter = if (memberFilter == b.memberId) null else b.memberId
                    refresh()
                }
            }
            val head = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                gravity = Gravity.CENTER_VERTICAL
            }
            head.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addView(TextView(this@CustodyActivity).apply {
                    text = b.memberName.ifBlank { "بدون اسم" } + (if (memberFilter == b.memberId) "  ✓" else "")
                    textSize = 15f
                    setTypeface(Fonts.weight(this@CustodyActivity, Fonts.BOLD))
                    setTextColor(Tokens.textPrimary)
                })
                addView(TextView(this@CustodyActivity).apply {
                    text = b.role + " · تسليم " + Tokens.money(b.given) + " · تسوية " + Tokens.money(b.settled)
                    textSize = Tokens.caption
                    setTextColor(Tokens.textMuted)
                })
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            head.addView(Tokens.numberView(
                this@CustodyActivity,
                Tokens.money(b.due),
                Tokens.statNumber,
                if (b.owedToCompany) Tokens.negativeDark else if (b.owedToRep) Tokens.positive else Tokens.textMuted,
            ))
            card.addView(head)
            movements.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(6) })
        }

        val count = try { store.count(memberFilter, query) } catch (e: Throwable) { 0 }
        movements.addView(TextView(this).apply {
            text = "الحركات · $count" + (memberFilter?.let { id -> balances.firstOrNull { it.memberId == id }?.let { " · " + it.memberName } } ?: "")
            textSize = Tokens.label
            setTypeface(Fonts.weight(this@CustodyActivity, Fonts.BOLD))
            setTextColor(Tokens.textPrimary)
            setPadding(dp(4), dp(10), dp(4), dp(4))
        })
        loadMore()
    }

    private fun loadMore() {
        if (exhausted) return
        val rows = store.page(memberFilter, shown, pageSize, query)
        for (m in rows) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                gravity = Gravity.CENTER_VERTICAL
                background = Tokens.tile(this@CustodyActivity)
                setPadding(dp(12), dp(8), dp(12), dp(8))
                setOnClickListener { editMovement(m) }
            }
            row.addView(LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addView(TextView(this@CustodyActivity).apply {
                    text = m.memberName.ifBlank { "بدون اسم" } + " · " + m.kindLabel
                    textSize = 14f
                    setTextColor(Tokens.textPrimary)
                    setTypeface(Fonts.weight(this@CustodyActivity, Fonts.BOLD))
                })
                addView(TextView(this@CustodyActivity).apply {
                    text = (m.note ?: "") + (if (m.day.isNotBlank()) " · " + Tokens.ltr(m.day) else "")
                    textSize = Tokens.caption
                    setTextColor(Tokens.textMuted)
                })
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            row.addView(Tokens.numberView(
                this@CustodyActivity, Tokens.money(m.amount), Tokens.rowNumber,
                if (m.given) Tokens.textPrimary else Tokens.positive,
            ))
            movements.addView(row, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(4) })
        }
        shown += rows.size
        if (rows.size < pageSize) exhausted = true
        // **«المزيد» بدل تحميل الكل**: القايمة بتكبر بدوسة، مش بتحميل كل الحركات مرة واحدة.
        if (!exhausted) {
            movements.addView(Tokens.action(this, "المزيد").apply {
                setOnClickListener {
                    movements.removeView(this)
                    loadMore()
                }
            })
        }
    }

    private fun editMovement(existing: CustodyStore.Movement?) {
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(8), dp(16), dp(8))
        }
        val members = AndroidDb.get(this).members()
        val found = members.indexOfFirst { it.id == existing?.memberId }
        // **مندوب اتشال من الفريق**: الحركة تفتح للقراءة بس — ممنوع `index 0` يحوّل الفلوس
        // لمندوب تاني بالغلط.
        if (existing != null && found < 0) {
            Tokens.dialog(this)
                .setTitle("حركة عهدة — للقراءة بس")
                .setMessage(
                    "المندوب: " + existing.memberName.ifBlank { "مندوب محذوف" } +
                        "\nالنوع: " + existing.kindLabel +
                        "\nالمبلغ: " + Tokens.money(existing.amount) +
                        (existing.note?.takeIf { it.isNotBlank() }?.let { "\nملاحظة: $it" } ?: "") +
                        (if (existing.day.isNotBlank()) "\nاليوم: " + dateText(existing.day) else "") +
                        "\n\nالمندوب ده مش في الفريق، فالحركة ما تتعدّلش."
                )
                .setPositiveButton("رجوع", null)
                .show()
            return
        }
        var memberIndex = if (existing == null) 0 else found
        var kind = existing?.kind ?: CustodyStore.GIVE
        if (members.isEmpty()) {
            toast("ضيف مندوب من شاشة الفريق الأول")
            return
        }
        val memberBtn = Tokens.action(this, members.getOrNull(memberIndex)?.name ?: "اختار المندوب").apply {
            setOnClickListener {
                Tokens.dialog(this@CustodyActivity).setTitle("المندوب")
                    .setItems(members.map { it.name }.toTypedArray()) { _, which ->
                        memberIndex = which
                        text = members[which].name
                    }.show()
            }
        }
        form.addView(memberBtn)
        val kindBtn = Tokens.action(this, if (kind == CustodyStore.GIVE) "تسليم عهدة" else "تسوية").apply {
            setOnClickListener {
                kind = if (kind == CustodyStore.GIVE) CustodyStore.SETTLE else CustodyStore.GIVE
                text = if (kind == CustodyStore.GIVE) "تسليم عهدة" else "تسوية"
            }
        }
        form.addView(kindBtn)
        val amount = Tokens.field(this, "المبلغ", android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL)
            .apply { setText(existing?.amount?.toString() ?: "") }
        form.addView(amount)
        val note = Tokens.field(this, "ملاحظات").apply { setText(existing?.note ?: "") }
        form.addView(note)

        val dialog = Tokens.dialog(this)
            .setTitle(if (existing == null) "حركة عهدة" else "تعديل الحركة")
            .setView(ScrollView(this).apply { addView(form) })
            .setPositiveButton("حفظ", null)
            .setNegativeButton("إلغاء", null)
            .setNeutralButton(if (existing == null) "" else "حذف", null)
            .create()
        dialog.setOnShowListener {
            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val m = members.getOrNull(memberIndex) ?: return@setOnClickListener
                val draft = CustodyStore.Draft(m.id, kind, Tokens.parseNumber(amount.text) ?: 0.0, note.text?.toString()?.trim()?.ifBlank { null })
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
                    toast("اتشالت الحركة")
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
