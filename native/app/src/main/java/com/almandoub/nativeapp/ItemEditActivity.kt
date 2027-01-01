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

/** **إضافة أو تعديل صنف**: الاسم والكود والوحدة والوحدة الكبيرة والأسعار وحد الطلب. */
class ItemEditActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private var itemId: String? = null
    private lateinit var name: EditText
    private lateinit var code: EditText
    private lateinit var altCode: EditText
    private lateinit var unit: EditText
    private lateinit var unit2: EditText
    private lateinit var factor: EditText
    private lateinit var unit2Price: EditText
    private lateinit var salePrice: EditText
    private lateinit var costPrice: EditText
    private lateinit var minQty: EditText
    private lateinit var qty: EditText
    private var saving = false
    private val newId = java.util.UUID.randomUUID().toString()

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
        altCode = field(root, "الرقم البديل (اختياري) — البحث بيلاقي الصنف بيه كمان", decimal = false)
        unit = field(root, "الوحدة (قطعة · كيلو …)", decimal = false)
        unit2 = field(root, "الوحدة الكبيرة (كرتونة …)", decimal = false)
        factor = field(root, "معامل الوحدة الكبيرة (مثال: ١٢ لو الكرتونة ١٢ قطعة)")
        unit2Price = field(root, "سعر الوحدة الكبيرة")
        salePrice = field(root, "سعر البيع")
        costPrice = field(root, "سعر التكلفة")
        minQty = field(root, "حد الطلب")
        qty = field(root, "الكمية المخزّنة (الافتتاحي)")

        root.addView(Tokens.action(this, "احفظ", primary = true).apply { setOnClickListener { save() } })
        if (itemId != null && StoreInfo.canDelete(this)) {
            root.addView(Tokens.action(this, "").apply {
                text = "احذف الصنف"
                setOnClickListener {
                    val refusal = db.deleteItem(itemId!!)
                    if (refusal != null) {
                        Tokens.dialog(this@ItemEditActivity).setMessage(refusal).setPositiveButton("تمام", null).show()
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

    private fun load(id: String) {
        val d = db.itemDetail(id) ?: return
        name.setText(d.name)
        code.setText(d.code ?: "")
        altCode.setText(d.altCode ?: "")
        unit.setText(d.unit ?: "")
        unit2.setText(d.unit2Name ?: "")
        factor.setText(if (d.unit2Factor > 1.0) Tokens.editNumber(d.unit2Factor) else "")
        unit2Price.setText(if (d.unit2Price != 0.0) Tokens.editNumber(d.unit2Price) else "")
        salePrice.setText(Tokens.editNumber(d.salePrice))
        costPrice.setText(Tokens.editNumber(d.costPrice))
        minQty.setText(Tokens.editNumber(d.minQty))
        qty.setText(Tokens.editNumber(d.stored))
    }

    private fun num(e: EditText): Double = Tokens.parseNumber(e.text) ?: 0.0

    private fun draft() = BackupStore.ItemDraft(
        name = name.text.toString().trim(),
        code = code.text.toString().trim().ifEmpty { null },
        altCode = altCode.text.toString().trim().ifEmpty { null },
        unit = unit.text.toString().trim().ifEmpty { null },
        unit2Name = unit2.text.toString().trim().ifEmpty { null },
        unit2Factor = num(factor),
        unit2Price = num(unit2Price),
        salePrice = num(salePrice),
        costPrice = num(costPrice),
        minQty = num(minQty),
        qty = num(qty),
    )

    private fun save() {
        if (saving) return
        val d = draft()
        if (d.name.isEmpty()) {
            Tokens.dialog(this).setMessage("اكتب اسم الصنف").setPositiveButton("تمام", null).show()
            return
        }
        saving = true
        val id = itemId
        Thread {
            val error = try {
                if (id == null) db.saveItem(d, newId) else db.updateItem(id, d)
                null
            } catch (e: Throwable) {
                e
            }
            runOnUiThread {
                saving = false
                if (error == null) finish() else Tokens.dialog(this)
                    .setMessage("ماحفظتش: ${error.message}").setPositiveButton("تمام", null).show()
            }
        }.start()
    }
}
