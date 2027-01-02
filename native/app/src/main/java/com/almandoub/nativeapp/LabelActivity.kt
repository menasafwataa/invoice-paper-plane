package com.almandoub.nativeapp

import android.content.Context
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **طباعة ليبل**: تختار صنف أو أكتر، ولكل صنف عدد نسخه، وتختار المقاس، وتطبع.
 *
 * الرسم كله في `core` ([Label.sheetHtml]) — الشاشة بتجمع الاختيارات بس وبتسلّمها، فالليبل
 * اللي بيطلع على ورق الليبل هو نفسه اللي هيطلع على الطباعة الحرارية المباشرة لما تدخل.
 *
 * الطباعة على نفس مسار الإيصال: WebView + طابعة أندرويد (بلوتوث · شبكة · USB).
 */
class LabelActivity : ChildActivity() {

    private val db get() = AndroidDb.get(this)
    private var sizeId = "40x30"

    /** الطابعة اللي عنده: رول ٨٠ مم — الليبل بيتطبع عليه بعرضه الحقيقي. */
    private var onRoll = true

    /** اللي اتختار: معرّف الصنف ← (الاسم، السعر، الكود، عدد النسخ). */
    private class Pick(val name: String, val price: Double, val code: String?, var copies: Int)

    private val picked = LinkedHashMap<String, Pick>()
    private lateinit var basket: LinearLayout
    private lateinit var list: LinearLayout
    private lateinit var search: android.widget.EditText
    private var printBtn: android.widget.Button? = null

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        // **بوابة الدور على الشاشة نفسها** (٢ يناير ٢٠٢٧): مش على الزرار — فأي Intent من أي
        // مكان بيتقفل، مش بس اللي من القايمة.
        if (StoreInfo.blocked(this, "stock_adjust", "طباعة الليبل")) return
        build()
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun build() {
        val col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(16), dp(16), dp(40))
        }
        val scroll = ScrollView(this)
        scroll.addView(col)

        col.addView(Tokens.numberView(this, "طباعة ليبل", Tokens.title).apply { setPadding(0, 0, 0, 8) })
        col.addView(
            Tokens.captionView(
                this,
                "اسم المحل واسم الصنف وسعره وباركوده. دوس على الصنف ياخد نسخة، ودوس تاني تزود.",
            ).apply { setPadding(0, 0, 0, 14) },
        )

        val store = StoreInfo.name(this)
        if (store.isNotBlank()) {
            col.addView(Tokens.captionView(this, "المحل على الليبل: " + store).apply { setPadding(0, 0, 0, 10) })
        }

        // ——— المقاس والورق ———
        val sizeCard = Tokens.card(this)
        sizeCard.addView(Tokens.labelView(this, "المقاس"))
        val sizeRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (s in Label.sizes) {
            val b = Tokens.action(this, (if (s.id == sizeId) "✓ " else "") + s.label, primary = s.id == sizeId)
            b.setOnClickListener { sizeId = s.id; build() }
            sizeRow.addView(b, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                setMargins(dp(2), dp(2), dp(2), dp(2))
            })
        }
        sizeCard.addView(sizeRow)
        sizeCard.addView(Tokens.labelView(this, "الورق").apply { setPadding(0, dp(8), 0, 0) })
        val paperRow = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val paperBtn = Tokens.action(this, (if (!onRoll) "✓ " else "") + "ورق ليبل", primary = !onRoll)
        paperBtn.setOnClickListener { onRoll = false; build() }
        val rollBtn = Tokens.action(this, (if (onRoll) "✓ " else "") + "رول ٨٠ مم", primary = onRoll)
        rollBtn.setOnClickListener { onRoll = true; build() }
        paperRow.addView(paperBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        paperRow.addView(rollBtn, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        sizeCard.addView(paperRow)
        sizeCard.addView(
            Tokens.captionView(this, "على الرول الليبل بيطلع بعرضه الحقيقي فوق الورقة — من غير مطّ ولا قص.")
                .apply { setPadding(0, dp(6), 0, 0) },
        )
        col.addView(sizeCard)

        // ——— اللي اتختار ———
        basket = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        col.addView(basket)
        paintBasket()

        // **زرار الطبع** فوق قايمة الأصناف.
        val printButton = Tokens.action(this, "اطبع الليبل", primary = true)
        printButton.setOnClickListener { printSheet() }
        printBtn = printButton
        col.addView(printButton)

        // ——— الأصناف ———
        // **أيقونة الكاميرا جوّه خانة البحث**: تمسح، والكود بيتحط في الخانة ويفلتر الأصناف.
        lateinit var searchBox: Tokens.SearchBox
        searchBox = Tokens.searchWithScan(this, "ابحث باسم الصنف أو الكود أو الباركود") {
            scanBarcodeInto { code -> searchBox.field.setText(code) }
        }
        search = searchBox.field
        col.addView(searchBox.view)
        list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        col.addView(list)
        search.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) = fillList(s?.toString())
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        fillList(null)
        setContentView(scroll)
    }

    private fun addCopy(id: String, name: String, code: String?) {
        val existing = picked[id]
        if (existing != null) {
            existing.copies++
        } else {
            picked[id] = Pick(name, db.salePrice(id), code, 1)
        }
        refresh()
    }

    private fun removeItem(id: String) {
        picked.remove(id)
        refresh()
    }

    /** إعادة رسم السلة والقايمة من غير ما الشاشة تقفل وترجع. */
    private fun refresh() {
        paintBasket()
        fillList(search.text?.toString())
    }

    /** قايمة الأصناف: كل صنف بيورّي كام نسخة اتختارت منه. */
    private fun fillList(q: String?) {
        list.removeAllViews()
        for (p in db.itemsPage(0, 20, q)) {
            val count = picked[p.id]?.copies ?: 0
            val row = Tokens.action(
                this,
                (if (count > 0) "✓ " else "") + p.name + " — " + money(db.salePrice(p.id)) +
                    (if (count > 0) " · " + count + " نسخة" else ""),
                primary = count > 0,
            )
            row.setOnClickListener { addCopy(p.id, p.name, p.code) }
            row.setOnLongClickListener { removeItem(p.id); true }
            list.addView(row)
        }
    }

    private fun paintBasket() {
        basket.removeAllViews()
        val items = picked.values.toList()
        if (items.isEmpty()) {
            basket.addView(Tokens.captionView(this, "مفيش أصناف مختارة — دوس على صنف من القايمة تحت."))
            printBtn?.text = "اطبع الليبل"
            return
        }
        val card = Tokens.card(this)
        card.addView(Tokens.labelView(this, "اللي هيطلع: " + Label.copies(items.map { it.toLabelItem() }) + " ليبل"))
        for ((id, p) in picked) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                layoutDirection = View.LAYOUT_DIRECTION_RTL
                setPadding(0, dp(4), 0, dp(4))
            }
            row.addView(TextView(this).apply {
                text = p.name
                textSize = 15f
                setTextColor(Tokens.textPrimary)
                setPadding(0, dp(8), 0, 0)
            }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
            val minus = Tokens.chip(this, "-", tappable = true)
            minus.setOnClickListener {
                if (p.copies <= 1) picked.remove(id) else p.copies--
                refresh()
            }
            val count = Tokens.chip(this, p.copies.toString())
            val plus = Tokens.chip(this, "+", tappable = true)
            plus.setOnClickListener { p.copies++; refresh() }
            row.addView(minus)
            row.addView(count)
            row.addView(plus)
            card.addView(row)
        }
        basket.addView(card)
        printBtn?.text = "اطبع " + Label.copies(items.map { it.toLabelItem() }) + " ليبل"
    }

    private fun Pick.toLabelItem(): Label.Item = Label.Item(name, price, code, copies)

    private fun printSheet() {
        val items = picked.values.map { it.toLabelItem() }
        if (items.isEmpty()) return
        val size = Label.size(sizeId)
        val total = Label.copies(items)
        Tokens.dialog(this)
            .setTitle("طباعة ليبل")
            .setMessage(
                total.toString() + " ليبل · " + size.label + " · " +
                    (if (onRoll) "رول ٨٠ مم" else "ورق ليبل"),
            )
            .setNegativeButton("رجوع", null)
            .setPositiveButton("اطبع") { _, _ ->
                val html = Label.sheetHtml(items, size, onRoll, StoreInfo.name(this))
                val web = android.webkit.WebView(this)
                web.settings.javaScriptEnabled = false
                web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
                web.webViewClient = object : android.webkit.WebViewClient() {
                    override fun onPageFinished(view: android.webkit.WebView, url: String) {
                        val pm = getSystemService(Context.PRINT_SERVICE) as android.print.PrintManager
                        val adapter = view.createPrintDocumentAdapter("label-" + size.id)
                        pm.print("ليبل", adapter, null)
                    }
                }
            }
            .show()
    }

    private fun money(v: Double): String = Tokens.moneyLtr(v)
}
