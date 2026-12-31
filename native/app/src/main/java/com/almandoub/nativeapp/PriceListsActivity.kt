package com.almandoub.nativeapp

import android.app.AlertDialog
import android.graphics.Typeface
import android.text.InputType
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **قوايم الأسعار**: قايمة باسم، وسعر لكل صنف جواها، والعميل بيتاخد سعره من قايمته.
 * الترتيب اللي الفاتورة بتمشي عليه: سعر القايمة لو أكبر من صفر ← آخر سعر اتباع للعميل ده ← سعر الصنف.
 */
class PriceListsActivity : ChildActivity() {

    private val db get() = AndroidDb.get(this)

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        build()
    }

    private fun build() {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(28, 28, 28, 40)
        }
        val scroll = ScrollView(this)
        scroll.addView(col)

        col.addView(TextView(this).apply {
            text = "قوايم الأسعار"
            textSize = 22f
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, 0, 0, 10)
        })
        col.addView(TextView(this).apply {
            text = "العميل المربوط بقايمة بياخد سعرها. اللي مالوش قايمة بياخد الافتراضية، ولو مفيش: آخر سعر اتباع له، وإلا سعر الصنف."
            textSize = 13f
            setPadding(0, 0, 0, 14)
        })

        val lists = try {
            db.priceLists()
        } catch (e: Throwable) {
            col.addView(TextView(this).apply { text = "مش قادر يقرا القوايم: ${e.message}"; textSize = 14f })
            setContentView(scroll)
            return
        }

        if (lists.isEmpty()) {
            col.addView(TextView(this).apply {
                text = "مفيش قوايم لسه. اعمل قايمة وحدد أسعار الأصناف اللي فيها."
                textSize = 14f
            })
        }

        for (list in lists) {
            val card = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                setPadding(18, 16, 18, 16)
            }
            card.addView(TextView(this).apply {
                text = list.name + (if (list.isDefault) "  ·  افتراضية" else "")
                textSize = 17f
                setTypeface(typeface, Typeface.BOLD)
            })
            card.addView(TextView(this).apply {
                text = list.itemCount.toString() + " صنف ليه سعر في القايمة"
                textSize = 13f
                setPadding(0, 4, 0, 8)
            })
            card.addView(Button(this).apply {
                text = "أسعار الأصناف"
                setOnClickListener { pickItemForPrice(list.id, list.name) }
            })
            card.addView(Button(this).apply {
                text = if (list.isDefault) "افتراضية بالفعل" else "خليها الافتراضية"
                isEnabled = !list.isDefault
                setOnClickListener {
                    db.updatePriceList(list.id, list.name, true)
                    build()
                }
            })
            card.addView(Button(this).apply {
                text = "غيّر الاسم"
                setOnClickListener { rename(list.id, list.name) }
            })
            card.addView(Button(this).apply {
                text = "احذف القايمة"
                setOnClickListener { confirmDelete(list.id, list.name) }
            })
            col.addView(card, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { bottomMargin = 18 })
        }

        col.addView(Button(this).apply {
            text = "قايمة جديدة"
            setOnClickListener { newList() }
        })
        setContentView(scroll)
    }

    private fun newList() {
        val input = EditText(this).apply {
            hint = "اسم القايمة (مثال: جملة)"
            inputType = InputType.TYPE_CLASS_TEXT
        }
        AlertDialog.Builder(this)
            .setTitle("قايمة جديدة")
            .setView(input)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("أضف") { _, _ ->
                val name = input.text.toString().trim()
                if (name.isNotEmpty()) {
                    db.savePriceList(name)
                    build()
                }
            }
            .show()
    }

    private fun rename(id: String, oldName: String) {
        val input = EditText(this).apply {
            setText(oldName)
            inputType = InputType.TYPE_CLASS_TEXT
        }
        AlertDialog.Builder(this)
            .setTitle("اسم القايمة")
            .setView(input)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("احفظ") { _, _ ->
                val name = input.text.toString().trim()
                if (name.isNotEmpty()) {
                    db.updatePriceList(id, name, db.priceLists().firstOrNull { it.id == id }?.isDefault == true)
                    build()
                }
            }
            .show()
    }

    private fun confirmDelete(id: String, name: String) {
        AlertDialog.Builder(this)
            .setMessage("هتتشال القايمة «$name» وأسعارها، والعملا اللي عليها يترجعوا من غير قايمة. متأكد؟")
            .setNegativeButton("رجوع", null)
            .setPositiveButton("احذف") { _, _ ->
                db.deletePriceList(id)
                build()
            }
            .show()
    }

    /** اختيار صنف، وبعدين سعره في القايمة دي. */
    private fun pickItemForPrice(listId: String, listName: String) {
        val input = EditText(this).apply { hint = "ابحث باسم الصنف أو الكود" }
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        val dialog = AlertDialog.Builder(this).setTitle("سعر في «$listName»").setView(
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addView(input)
                addView(scroll)
            },
        ).setNegativeButton("إلغاء", null).create()

        fun fill(q: String?) {
            list.removeAllViews()
            for (p in db.itemsPage(0, 15, q)) {
                val current = db.listPrice(listId, p.id)
                list.addView(Button(this).apply {
                    text = p.name + (if (current != null) " — " + money(current) else " — من غير سعر")
                    textSize = 13f
                    setOnClickListener {
                        dialog.dismiss()
                        askPrice(listId, p.id, p.name, current)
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
        dialog.show()
    }

    private fun askPrice(listId: String, productId: String, productName: String, current: Double?) {
        val input = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            if (current != null && current > 0) setText(current.toString())
            hint = "السعر في القايمة"
        }
        AlertDialog.Builder(this)
            .setTitle(productName)
            .setMessage("سعر الصنف في القايمة. صفر معناه: امشي لآخر سعر اتباع للعميل.")
            .setView(input)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("احفظ") { _, _ ->
                val v = input.text.toString().trim().toDoubleOrNull()
                if (v != null) {
                    db.setListPrice(listId, productId, v)
                    build()
                }
            }
            .show()
    }

    private fun money(v: Double): String =
        "\u2066" + String.format(java.util.Locale.US, "%,.2f", v) + "\u2069"
}
