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
        // **بوابة الدور على الشاشة نفسها** (٢ يناير ٢٠٢٧): مش على الزرار — فأي Intent من أي
        // مكان بيتقفل، مش بس اللي من القايمة.
        if (StoreInfo.blocked(this, "price_lists", "قوايم الأسعار")) return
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

        col.addView(Tokens.numberView(this, "قوايم الأسعار", Tokens.title).apply {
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
            val card = Tokens.card(this)
            card.addView(Tokens.numberView(this, list.name + (if (list.isDefault) "  ·  افتراضية" else ""), Tokens.numberSmall))
            card.addView(Tokens.captionView(this, list.itemCount.toString() + " صنف ليه سعر في القايمة").apply {
                setPadding(0, 4, 0, 8)
            })
            card.addView(Tokens.action(this, "أسعار الأصناف", primary = true).apply {
                setOnClickListener { pickItemForPrice(list.id, list.name) }
            })
            card.addView(Tokens.action(this, if (list.isDefault) "افتراضية بالفعل" else "خليها الافتراضية").apply {
                isEnabled = !list.isDefault
                setOnClickListener {
                    db.updatePriceList(list.id, list.name, true)
                    build()
                }
            })
            card.addView(Tokens.action(this, "غيّر الاسم").apply {
                setOnClickListener { rename(list.id, list.name) }
            })
            card.addView(Tokens.action(this, "احذف القايمة").apply {
                setOnClickListener { confirmDelete(list.id, list.name) }
            })
            col.addView(card, LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                LinearLayout.LayoutParams.WRAP_CONTENT,
            ).apply { bottomMargin = 18 })
        }

        col.addView(Tokens.action(this, "قايمة جديدة", primary = true).apply {
            setOnClickListener { newList() }
        })
        setContentView(scroll)
    }

    private fun newList() {
        val input = Tokens.field(this).apply {
            hint = "اسم القايمة (مثال: جملة)"
            inputType = InputType.TYPE_CLASS_TEXT
        }
        Tokens.dialog(this)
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
        val input = Tokens.field(this).apply {
            setText(oldName)
            inputType = InputType.TYPE_CLASS_TEXT
        }
        Tokens.dialog(this)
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
        Tokens.dialog(this)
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
        // **أيقونة المسح جوّه الخانة**: تمسح الباركود، والنص بيتحط في الخانة ويفلتر.
        lateinit var searchBox: Tokens.SearchBox
        searchBox = Tokens.searchWithScan(this, "ابحث باسم الصنف أو الكود أو الباركود") {
            scanBarcodeInto { code -> searchBox.field.setText(code) }
        }
        val input = searchBox.field
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list) }
        val dialog = Tokens.dialog(this).setTitle("سعر في «$listName»").setView(
            LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                addView(searchBox.view)
                addView(scroll)
            },
        ).setNegativeButton("إلغاء", null).create()

        fun fill(q: String?) {
            list.removeAllViews()
            for (p in db.itemsPage(0, 15, q)) {
                val current = db.listPrice(listId, p.id)
                list.addView(Tokens.action(this, "").apply {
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
        val input = Tokens.field(this).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or InputType.TYPE_NUMBER_FLAG_DECIMAL
            if (current != null && current > 0) setText(Tokens.editNumber(current))
            hint = "السعر في القايمة"
        }
        Tokens.dialog(this)
            .setTitle(productName)
            .setMessage("سعر الصنف في القايمة. صفر معناه: امشي لآخر سعر اتباع للعميل.")
            .setView(input)
            .setNegativeButton("إلغاء", null)
            .setPositiveButton("احفظ") { _, _ ->
                val v = Tokens.parseNumber(input.text)
                if (v != null) {
                    db.setListPrice(listId, productId, v)
                    build()
                }
            }
            .show()
    }

    private fun money(v: Double): String = Tokens.moneyLtr(v)
}
