package com.almandoub.nativeapp

import android.app.AlertDialog
import android.content.Context
import android.graphics.Typeface
import android.text.InputType
import android.view.View
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **طباعة ليبل**: تختار صنف، تختار المقاس، وتطبع على نفس مسار الطباعة بتاع البرنامج
 * (الطابعة اللي متوصلة بالبلوتوث أو الشبكة أو USB بتظهر في شاشة الطباعة زي الإيصال بالظبط).
 */
class LabelActivity : ChildActivity() {

    private val db get() = AndroidDb.get(this)
    private var sizeId = "40x30"

    /** الطابعة اللي عنده: رول ٨٠ مم — الليبل بيتطبع عليه بعرضه الحقيقي. */
    private var onRoll = true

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

        col.addView(Tokens.numberView(this, "طباعة ليبل", Tokens.title).apply { setPadding(0, 0, 0, 8) })
        col.addView(Tokens.captionView(this, "اسم الصنف وسعره وباركوده على المقاس اللي تختاره.").apply {
            setPadding(0, 0, 0, 14)
        })

        val sizeCard = Tokens.card(this)
        sizeCard.addView(Tokens.labelView(this, "المقاس"))
        for (s in Label.sizes) {
            sizeCard.addView(Tokens.action(this, (if (s.id == sizeId) "✓ " else "") + s.label, primary = s.id == sizeId).apply {
                setOnClickListener {
                    sizeId = s.id
                    build()
                }
            })
        }
        col.addView(sizeCard)

        val paperCard = Tokens.card(this)
        paperCard.addView(Tokens.labelView(this, "الورق"))
        paperCard.addView(Tokens.action(this, (if (!onRoll) "✓ " else "") + "ورق ليبل بالمقاس", primary = !onRoll).apply {
            setOnClickListener {
                onRoll = false
                build()
            }
        })
        paperCard.addView(Tokens.action(this, (if (onRoll) "✓ " else "") + "رول إيصال ٨٠ مم", primary = onRoll).apply {
            setOnClickListener {
                onRoll = true
                build()
            }
        })
        paperCard.addView(Tokens.captionView(this, "على الرول الليبل بيطلع بعرضه الحقيقي فوق الورقة — من غير مطّ ولا قص."))
        col.addView(paperCard)

        // **أيقونة الكاميرا جوّه خانة البحث**: تمسح، والكود بيتحط في الخانة ويفلتر الأصناف.
        lateinit var searchBox: Tokens.SearchBox
        searchBox = Tokens.searchWithScan(this, "ابحث باسم الصنف أو الكود أو الباركود") {
            scanBarcodeInto { code -> searchBox.field.setText(code) }
        }
        val search = searchBox.field
        col.addView(searchBox.view)
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        col.addView(list)

        fun fill(q: String?) {
            list.removeAllViews()
            for (p in db.itemsPage(0, 20, q)) {
                list.addView(Tokens.action(this, p.name + " — " + money(db.salePrice(p.id))).apply {
                    // **الليبل بيطبع الباركود الجديد**، ولو الصنف مالوش باركود بيرجع للكود القديم زي ما كان.
                    setOnClickListener { print(p.id, p.name, db.barcodeFor(p.id)) }
                })
            }
        }
        search.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(s: android.text.Editable?) = fill(s?.toString())
            override fun beforeTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
            override fun onTextChanged(s: CharSequence?, a: Int, b: Int, c: Int) {}
        })
        fill(null)
        setContentView(scroll)
    }

    /** نفس مسار الإيصال: WebView بيتحمّل بمقاس الورق، وبعدين طابعة أندرويد بتفتح. */
    private fun print(productId: String, name: String, code: String?) {
        val size = Label.size(sizeId)
        val price = db.salePrice(productId)
        val html = Label.html(name, price, code, size, roll = onRoll)
        Tokens.dialog(this)
            .setTitle("طباعة ليبل")
            .setMessage(name + "\n" + size.label + " · " + (if (onRoll) "رول ٨٠ مم" else "ورق ليبل"))
            .setNegativeButton("رجوع", null)
            .setPositiveButton("اطبع") { _, _ -> sendToPrinter(html, size, name) }
            .show()
    }

    private fun sendToPrinter(html: String, size: Label.Size, name: String) {
        val web = android.webkit.WebView(this)
        web.settings.javaScriptEnabled = false
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
        web.webViewClient = object : android.webkit.WebViewClient() {
            override fun onPageFinished(view: android.webkit.WebView, url: String) {
                val pm = getSystemService(Context.PRINT_SERVICE) as android.print.PrintManager
                val adapter = view.createPrintDocumentAdapter("label-" + size.id)
                pm.print("ليبل " + name, adapter, null)
            }
        }
    }

    private fun money(v: Double): String = Tokens.moneyLtr(v)
}
