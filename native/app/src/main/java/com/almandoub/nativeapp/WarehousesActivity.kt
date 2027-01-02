package com.almandoub.nativeapp

import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **المخازن والتحويل**: مخزن واحد أو أكتر، رصيد كل صنف في المخزن المختار، تحويل بين المخازن
 * (طلب ثم تنفيذ)، وسجل التحويلات.
 *
 * القاعدة اللي الشاشة بتحرسها: **التحويل بين المخازن ما بيغيّرش إجمالي الشركة** — الرصيد بيتنقل
 * بحركتين مسجّلتين، والرقم اللي فوق بيفضل زي ما هو. التحويل بيظهر لما يبقى فيه أكتر من مخزن؛
 * بمخزن واحد الشاشة شغالة عادي وبتقول إن مفيش تحويل.
 */
class WarehousesActivity : ChildActivity() {

    private lateinit var store: WarehouseStore
    private lateinit var box: LinearLayout
    private lateinit var header: TextView
    private var selected: String? = null
    private var shown = 0
    private val pageSize = 30
    private var exhausted = false

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        // **`warehouses`**: شاشة المخازن مفتاحها لوحدها — «المخزون» مش معناها «المخازن».
        if (StoreInfo.blocked(this, "warehouses", "المخازن")) return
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
        store = WarehouseStore(db.sql, db)
        val scroll = ScrollView(this)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setBackgroundColor(Tokens.bg)
            setPadding(dp(12), dp(10), dp(12), dp(28))
        }
        root.addView(TextView(this).apply {
            text = "المخازن والتحويل"
            textSize = Tokens.title
            setTypeface(Fonts.weight(this@WarehousesActivity, Fonts.BOLD))
            setTextColor(Tokens.textPrimary)
        })
        header = TextView(this).apply { textSize = Tokens.caption; setTextColor(Tokens.textMuted) }
        root.addView(header)
        val buttons = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        buttons.addView(Tokens.action(this, "+ مخزن", primary = false).apply {
            setOnClickListener { addWarehouse() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(4) })
        buttons.addView(Tokens.action(this, "تحويل", primary = true).apply {
            setOnClickListener { transferDialog() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(buttons)
        box = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        root.addView(box)
        scroll.addView(root)
        setContentView(scroll)
        refresh()
    }

    private fun refresh() {
        shown = 0
        exhausted = false
        box.removeAllViews()
        val warehouses = store.warehouses()
        if (warehouses.isEmpty()) {
            // **مخزن واحد افتراضي**: البرنامج ما يطلبش من المستخدم يعمل مخزن قبل ما يستخدمه.
            box.addView(TextView(this).apply {
                text = "مفيش مخازن مسجّلة. اعمل مخزن رئيسي عشان الأرصدة تبان."
                textSize = Tokens.small
                setTextColor(Tokens.textMuted)
                setPadding(dp(4), dp(8), dp(4), dp(8))
            })
            header.text = "المخازن · 0"
            return
        }
        if (selected == null || warehouses.none { it.id == selected }) selected = warehouses.first().id
        header.text = "المخازن · ${warehouses.size} · إجمالي الشركة " + Tokens.money(store.companyTotal())

        // اختيار المخزن
        val tabs = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        for (w in warehouses) {
            val active = w.id == selected
            tabs.addView(Tokens.action(this, w.name, primary = active).apply {
                textSize = Tokens.small
                setOnClickListener { selected = w.id; refresh() }
                setOnLongClickListener { warehouseActions(w); true }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(3) })
        }
        box.addView(tabs)

        val current = warehouses.first { it.id == selected }
        box.addView(LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            background = Tokens.tile(this@WarehousesActivity)
            setPadding(dp(12), dp(10), dp(12), dp(10))
            addView(Tokens.labelView(this@WarehousesActivity, current.name + " · " + current.kindLabel))
            addView(Tokens.numberView(this@WarehousesActivity, Tokens.money(store.warehouseTotal(current.id)), Tokens.screenNumber, Tokens.textPrimary))
            addView(Tokens.captionView(this@WarehousesActivity, "دوس مطوّل على اسم المخزن لتعديله أو حذفه"))
        }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(8) })

        // سجل التحويلات المطلوبة (اللي محتاجة تنفيذ) فوق
        val pending = store.transfers(WarehouseStore.REQUESTED, 0, 20)
        if (pending.isNotEmpty()) {
            box.addView(sectionTitle("تحويلات مطلوبة · ${pending.size}"))
            for (t in pending) box.addView(transferRow(t))
        }

        box.addView(sectionTitle("أرصدة المخزن"))
        loadStock()
        box.addView(sectionTitle("سجل التحويلات"))
        val history = store.transfers("all", 0, 20)
        if (history.isEmpty()) {
            box.addView(TextView(this).apply {
                text = if (warehouses.size < 2) "فيه مخزن واحد — التحويل يظهر لما يبقى فيه أكتر من مخزن."
                else "مفيش تحويلات لسه."
                textSize = Tokens.small
                setTextColor(Tokens.textMuted)
                setPadding(dp(4), dp(6), dp(4), dp(6))
            })
        } else for (t in history) box.addView(transferRow(t))
    }

    private fun sectionTitle(text: String): TextView = TextView(this).apply {
        this.text = text
        textSize = Tokens.label
        setTypeface(Fonts.weight(this@WarehousesActivity, Fonts.BOLD))
        setTextColor(Tokens.textPrimary)
        setPadding(dp(4), dp(10), dp(4), dp(4))
    }

    private fun loadStock() {
        val wid = selected ?: return
        val rows = store.stockPage(wid, null, shown, pageSize)
        for (r in rows) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                gravity = Gravity.CENTER_VERTICAL
                background = Tokens.tile(this@WarehousesActivity)
                setPadding(dp(12), dp(8), dp(12), dp(8))
            }
            card.addView(TextView(this@WarehousesActivity).apply {
                text = r.productName.ifBlank { "بدون اسم" }
                textSize = 14f
                setTextColor(Tokens.textPrimary)
                setTypeface(Fonts.weight(this@WarehousesActivity, Fonts.BOLD))
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            card.addView(Tokens.numberView(this@WarehousesActivity, r.qty.toString(), Tokens.rowNumber, Tokens.textPrimary))
            box.addView(card, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply { bottomMargin = dp(4) })
        }
        shown += rows.size
        if (rows.size < pageSize) exhausted = true
        if (!exhausted) {
            box.addView(Tokens.action(this, "المزيد").apply {
                setOnClickListener {
                    box.removeView(this)
                    loadStock()
                }
            })
        }
    }

    private fun transferRow(t: WarehouseStore.Transfer): View = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        background = Tokens.tile(this@WarehousesActivity)
        setPadding(dp(12), dp(8), dp(12), dp(8))
        addView(TextView(this@WarehousesActivity).apply {
            text = t.productName + " · " + Tokens.money(t.qty)
            textSize = 14f
            setTextColor(Tokens.textPrimary)
            setTypeface(Fonts.weight(this@WarehousesActivity, Fonts.BOLD))
        })
        addView(TextView(this@WarehousesActivity).apply {
            text = t.fromName + " إلى " + t.toName + " · " + t.statusLabel
            textSize = Tokens.caption
            setTextColor(if (t.done) Tokens.positive else if (t.status == WarehouseStore.CANCELLED) Tokens.textMuted else Tokens.warningDark)
        })
        if (!t.done && t.status != WarehouseStore.CANCELLED) {
            val actions = LinearLayout(this@WarehousesActivity).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
            }
            // **`stock_transfer`**: تنفيذ التحويل هو اللي بينقل رصيد — مش مجرد إنشاء طلب.
            if (StoreInfo.can(this@WarehousesActivity, "stock_transfer")) {
            actions.addView(Tokens.action(this@WarehousesActivity, "نفّذ", primary = true).apply {
                setOnClickListener {
                    val err = store.executeTransfer(t.id)
                    toast(err ?: "اتنفّذ التحويل — الرصيد اتنقل بحركتين")
                    refresh()
                }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginEnd = dp(4) })
            }
            actions.addView(Tokens.action(this@WarehousesActivity, "إلغاء").apply {
                setOnClickListener {
                    toast(store.cancelTransfer(t.id) ?: "اتلغى الطلب")
                    refresh()
                }
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            addView(actions)
        }
    }.also { it.setPadding(dp(12), dp(8), dp(12), dp(8)) }
        .let {
            LinearLayout(this).apply {
                addView(it, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
                setPadding(0, 0, 0, dp(4))
            }
        }

    private fun addWarehouse() {
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(8), dp(16), dp(8))
        }
        val name = Tokens.field(this, "اسم المخزن")
        form.addView(name)
        var kind = WarehouseStore.MAIN
        val kindBtn = Tokens.action(this, "مخزن رئيسي").apply {
            setOnClickListener {
                kind = if (kind == WarehouseStore.MAIN) WarehouseStore.VEHICLE else WarehouseStore.MAIN
                text = if (kind == WarehouseStore.MAIN) "مخزن رئيسي" else "عربية مندوب"
            }
        }
        form.addView(kindBtn)
        val dialog = Tokens.dialog(this).setTitle("مخزن جديد")
            .setView(form).setPositiveButton("حفظ", null).setNegativeButton("إلغاء", null).create()
        dialog.setOnShowListener {
            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val err = store.saveWarehouse(name.text?.toString().orEmpty(), kind)
                if (err != null) {
                    toast(err)
                    return@setOnClickListener
                }
                dialog.dismiss()
                refresh()
            }
        }
        dialog.show()
    }

    private fun warehouseActions(w: WarehouseStore.Warehouse) {
        Tokens.dialog(this).setTitle(w.name)
            .setItems(arrayOf("تعديل الاسم", "حذف المخزن")) { _, which ->
                if (which == 0) {
                    val field = Tokens.field(this).apply { setText(w.name) }
                    Tokens.dialog(this).setTitle("اسم المخزن").setView(field)
                        .setPositiveButton("حفظ") { _, _ ->
                            val err = store.saveWarehouse(field.text?.toString().orEmpty(), w.kind, w.memberId, w.id)
                            toast(err ?: "اتعدل الاسم")
                            refresh()
                        }
                        .setNegativeButton("إلغاء", null).show()
                } else {
                    val err = store.deleteWarehouse(w.id)
                    toast(err ?: "اتحذف المخزن")
                    refresh()
                }
            }.show()
    }

    private fun transferDialog() {
        val warehouses = store.warehouses()
        if (warehouses.size < 2) {
            toast("التحويل محتاج مخزنين على الأقل — اعمل مخزن تاني الأول")
            return
        }
        val from = warehouses.firstOrNull { it.id == selected } ?: warehouses.first()
        val to = warehouses.first { it.id != from.id }
        var fromIdx = warehouses.indexOfFirst { it.id == from.id }
        var toIdx = warehouses.indexOfFirst { it.id == to.id }
        var productId: String? = null
        var productName = "اختار الصنف"

        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(8), dp(16), dp(8))
        }
        val fromBtn = Tokens.action(this, "من · " + from.name).apply {
            setOnClickListener {
                Tokens.dialog(this@WarehousesActivity).setTitle("من مخزن")
                    .setItems(warehouses.map { it.name }.toTypedArray()) { _, which ->
                        fromIdx = which
                        text = "من · " + warehouses[which].name
                    }.show()
            }
        }
        form.addView(fromBtn)
        val toBtn = Tokens.action(this, "إلى · " + to.name).apply {
            setOnClickListener {
                Tokens.dialog(this@WarehousesActivity).setTitle("إلى مخزن")
                    .setItems(warehouses.map { it.name }.toTypedArray()) { _, which ->
                        toIdx = which
                        text = "إلى · " + warehouses[which].name
                    }.show()
            }
        }
        form.addView(toBtn)
        val productBtn = Tokens.action(this, productName).apply {
            setOnClickListener {
                val items = store.productsForTransfer(warehouses[fromIdx].id, null, 0, 200)
                if (items.isEmpty()) return@setOnClickListener
                Tokens.dialog(this@WarehousesActivity).setTitle("الصنف")
                    .setItems(items.map { it.productName + " · متاح " + it.qty }.toTypedArray()) { _, which ->
                        productId = items[which].productId
                        productName = items[which].productName
                        text = productName
                    }.show()
            }
        }
        form.addView(productBtn)
        val qty = Tokens.field(this, "الكمية", android.text.InputType.TYPE_CLASS_NUMBER or android.text.InputType.TYPE_NUMBER_FLAG_DECIMAL)
        form.addView(qty)

        val dialog = Tokens.dialog(this).setTitle("تحويل بين المخازن")
            .setView(ScrollView(this).apply { addView(form) })
            .setPositiveButton("طلب تحويل", null).setNegativeButton("إلغاء", null).create()
        dialog.setOnShowListener {
            dialog.getButton(android.app.AlertDialog.BUTTON_POSITIVE).setOnClickListener {
                val pid = productId
                if (pid == null) {
                    toast("اختار الصنف")
                    return@setOnClickListener
                }
                val draft = WarehouseStore.TransferDraft(
                    fromId = warehouses[fromIdx].id,
                    toId = warehouses[toIdx].id,
                    productId = pid,
                    qty = Tokens.parseNumber(qty.text) ?: 0.0,
                )
                val err = store.requestTransfer(draft)
                if (err != null) {
                    toast(err)
                    return@setOnClickListener
                }
                dialog.dismiss()
                toast("اتسجل الطلب — نفّذه من سجل التحويلات")
                refresh()
            }
        }
        dialog.show()
    }

    private fun toast(text: String) {
        android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show()
    }
}
