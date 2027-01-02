package com.almandoub.nativeapp

import android.os.Bundle
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

/**
 * **قايمة النواقص (محتاج شراء)** — الأصناف اللي وصلت حد الطلب أو خلصت، وكل واحد جنبه **الكمية
 * اللي محتاجها** = حد الطلب - المعروض (واللي خلص من غير حد طلب بياخد واحد على الأقل عشان
 * يبان في القايمة).
 *
 * الأرقام كلها من `ItemRow` اللي شاشة المخزون بتقرا بيه (`pageItemsFiltered`) — الشاشة بتجمع
 * الفرق وتطبعه، ومفيش رقم بيتحسب في القاعدة هنا ومفيش رقم مخزّن بيتغيّر.
 */
class ShoppingListActivity : ChildActivity() {

    private lateinit var db: BackupStore
    private lateinit var col: LinearLayout
    private lateinit var status: TextView
    private var rows: List<BackupStore.ItemRow> = emptyList()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **بوابة الدور على الشاشة نفسها** (٢ يناير ٢٠٢٧): مش على الزرار — فأي Intent من أي
        // مكان بيتقفل، مش بس اللي من القايمة.
        if (StoreInfo.blocked(this, "purchase_invoices", "قايمة المشتريات")) return
        try {
            db = AndroidDb.get(this)
            buildUi()
            load()
        } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        val head = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(12), dp(16), dp(4))
        }
        head.addView(TextView(this).apply {
            text = "قايمة النواقص"
            textSize = 20f
            setTypeface(typeface, android.graphics.Typeface.BOLD)
            setTextColor(Tokens.textPrimary)
        })
        status = TextView(this).apply {
            text = "بيقرا…"
            textSize = 12f
            setTextColor(Tokens.textMuted)
            setPadding(0, dp(4), 0, dp(4))
        }
        head.addView(status)
        root.addView(head)

        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(10), 0, dp(10), dp(4))
        }
        val printBtn = Tokens.action(this, "طباعة")
        printBtn.setOnClickListener { printList() }
        val shareBtn = Tokens.action(this, "مشاركة PDF")
        shareBtn.setOnClickListener { shareList() }
        fun half(v: View) = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { setMargins(dp(2), 0, dp(2), 0) }
        bar.addView(printBtn, half(printBtn))
        bar.addView(shareBtn, half(shareBtn))
        root.addView(bar)

        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(16), dp(4), dp(16), dp(24))
        }
        val scroll = ScrollView(this)
        scroll.addView(col)
        scroll.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        root.addView(scroll)
        setContentView(root)
    }

    private fun load() {
        Thread {
            val list = ArrayList<BackupStore.ItemRow>()
            try {
                // **اللي خلص** و**اللي وصل حد الطلب** — نفس فلتر شاشة المخزون بالحرف.
                for (statusKey in listOf("out", "low")) {
                    var offset = 0
                    while (true) {
                        // **الموقوف في الاستعلام مش في الشاشة** (عيب ٤٩): الفلترة بعد الصفحة
                        // كانت بتخلّي العدّ والترقيم غلط، وكانت الصفحة ترجع ٢٠٠ وفيهم موقوفين.
                        val page = db.pageItemsFiltered(
                            offset, 200, BackupStore.ItemFilter(status = statusKey, excludeStopped = true),
                        )
                        list.addAll(page)
                        if (page.size < 200) break
                        offset += page.size
                    }
                }
            } catch (e: Throwable) {
            }
            val sorted = list.sortedByDescending { needed(it) }
            runOnUiThread {
                rows = sorted
                paint(sorted)
            }
        }.start()
    }

    /** الكمية المطلوبة: حد الطلب - المعروض، وبحد أدنى ١ للصنف اللي خلص من غير حد طلب. */
    private fun needed(r: BackupStore.ItemRow): Double {
        val want = if (r.minQty > 0) r.minQty - r.onHand else if (r.onHand <= 0.004) 1.0 else 0.0
        return if (want > 0) Math.ceil(want * 100.0) / 100.0 else 0.0
    }

    private fun paint(list: List<BackupStore.ItemRow>) {
        col.removeAllViews()
        if (list.isEmpty()) {
            col.addView(TextView(this).apply {
                text = "مفيش نواقص — كل الأصناف فوق حد الطلب."
                textSize = 14f
                setTextColor(Tokens.textMuted)
                setPadding(0, dp(12), 0, dp(12))
            })
            status.text = "مفيش نواقص"
            return
        }
        status.text = "${list.size} صنف محتاج شراء"
        for (r in list) {
            col.addView(TextView(this).apply {
                val code = if (r.code.isNullOrBlank()) "" else "[" + r.code + "] "
                val unit = if (r.unit.isNullOrBlank()) "" else " " + r.unit
                text = code + r.name + " · اطلب " + Paper.qtyText(needed(r)) + unit +
                    " · المعروض " + Paper.qtyText(r.onHand) +
                    (if (r.minQty > 0) " · حد الطلب " + Paper.qtyText(r.minQty) else "")
                textSize = 14f
                setTextColor(Tokens.textPrimary)
                setPadding(0, dp(6), 0, dp(6))
            })
        }
    }

    private fun html(): String {
        val sb = StringBuilder()
        for (r in rows) {
            sb.append(
                "<tr><td>" + esc((if (r.code.isNullOrBlank()) "" else "[" + r.code + "] ") + r.name) +
                    "</td><td>" + esc(r.unit ?: "") +
                    "</td><td>" + Paper.qtyText(r.onHand) +
                    "</td><td>" + Paper.qtyText(r.minQty) +
                    "</td><td><b>" + Paper.qtyText(needed(r)) + "</b></td></tr>",
            )
        }
        return """
            <!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8">
            <style>
              body { font-family: sans-serif; padding: 12px; color: #222; }
              h1 { font-size: 18px; margin: 0 0 2px 0; }
              .sub { color: #666; font-size: 12px; margin-bottom: 10px; }
              table { width: 100%; border-collapse: collapse; font-size: 12px; }
              th, td { border-bottom: 1px solid #ddd; padding: 5px 4px; text-align: right; }
              th { background: #f4f4f4; }
            </style></head><body>
            <h1>قايمة النواقص (محتاج شراء)</h1>
            <div class="sub">${esc(StoreInfo.name(this))} · ${esc(java.time.LocalDate.now(BackupStore.CAIRO).toString())} · ${rows.size} صنف</div>
            <table>
              <tr><th>الصنف</th><th>الوحدة</th><th>المعروض</th><th>حد الطلب</th><th>اطلب</th></tr>
              $sb
            </table>
            </body></html>
        """.trimIndent()
    }

    private fun printList() {
        if (rows.isEmpty()) {
            Tokens.dialog(this).setMessage("مفيش نواقص تطبعها.").setPositiveButton("تمام", null).show()
            return
        }
        val web = android.webkit.WebView(this)
        web.settings.javaScriptEnabled = false
        web.loadDataWithBaseURL(null, html(), "text/html", "utf-8", null)
        web.webViewClient = object : android.webkit.WebViewClient() {
            override fun onPageFinished(view: android.webkit.WebView, url: String) {
                val pm = getSystemService(android.content.Context.PRINT_SERVICE) as android.print.PrintManager
                pm.print("قايمة النواقص", view.createPrintDocumentAdapter("shopping-list"), null)
            }
        }
    }

    private fun shareList() {
        if (rows.isEmpty()) {
            Tokens.dialog(this).setMessage("مفيش نواقص تبعتها.").setPositiveButton("تمام", null).show()
            return
        }
        PdfShare.share(this, html(), "نواقص-" + java.time.LocalDate.now(BackupStore.CAIRO))
    }

    private fun esc(v: String?): String = (v ?: "")
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
}
