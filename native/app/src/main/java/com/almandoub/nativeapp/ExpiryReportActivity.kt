package com.almandoub.nativeapp

import android.content.Context
import android.graphics.Typeface
import android.os.Bundle
import android.os.SystemClock
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import java.time.LocalDate
import java.time.ZoneId

/**
 * **تقرير الصلاحيات**: اللي انتهى، واللي فاضله لحد ٣٠ / ٦٠ / ٩٠ يوم — بالكمية اللي لسه موجودة
 * في كل تشغيلة، والأقرب انتهاءً الأول.
 *
 * كل رقم هنا جاي من `Expiry` (المستندات هي المصدر الوحيد): بند الشرا بتاريخ = تشغيلة،
 * وبنود البيع بتصرف منها بالأقرب أولًا. **الصنف اللي مالوش تاريخ ما بيظهرش هنا خالص**،
 * وما بيتأثرش بأي شكل.
 *
 * الشاشة بتفتح فورًا (مفيش شاشة تحميل)، والقراءة بتحصل في الخلفية والصفوف بتظهر لما تجهز.
 */
class ExpiryReportActivity : ChildActivity() {

    private lateinit var col: LinearLayout
    private lateinit var summary: LinearLayout
    private val started = SystemClock.uptimeMillis()
    private var report: Expiry.Report? = null
    private var today: String = LocalDate.now(ZoneId.of("Africa/Cairo")).toString()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // **مفيش بوابة دور هنا — بقصد** (قرار ٢ يناير ٢٠٢٧): الشاشة دي **قراءة بس**، مش بتغيّر
        // رقم ولا مخزون، والمندوب في الشارع هو أكتر واحد محتاجها (يعرف يبيع اللي قرب يخلص الأول).
        // وكانت على مفتاح `reports` — والمندوب **عنده** `reports` افتراضيًا (`Roles.kt:241`)،
        // فالبوابة كانت ميتة أصلًا. البيانات اللي فيها شايفها في قايمة الأصناف.
        try { buildUi() } catch (e: Throwable) {
            setContentView(TextView(this).apply { text = "خطأ: ${e.message}"; setPadding(24, 48, 24, 24) })
        }
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    private fun buildUi() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            setPadding(dp(12), dp(8), dp(12), 0)
        }
        bar.addView(Tokens.action(this, "طباعة").apply {
            setOnClickListener { print() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        // **مشاركة كـPDF** (#118): نفس الورقة اللي بتتطبع بالحرف.
        bar.addView(Tokens.action(this, "مشاركة PDF").apply {
            setOnClickListener { sharePdf() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        bar.addView(Tokens.action(this, "تحديث").apply {
            setOnClickListener { load() }
        }, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        root.addView(bar)

        summary = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(8), dp(16), 0)
        }
        root.addView(summary)

        col = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            layoutDirection = View.LAYOUT_DIRECTION_RTL
            setPadding(dp(16), dp(8), dp(16), dp(40))
        }
        val scroll = ScrollView(this)
        scroll.addView(col)
        scroll.layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f)
        root.addView(scroll)
        setContentView(root)

        // الشاشة ظاهرة فورًا؛ القراءة في الخلفية والصفوف بتيجي لما تجهز.
        load()
    }

    private fun load() {
        summary.removeAllViews()
        col.removeAllViews()
        col.addView(small("بيقرا المستندات…"))
        Thread {
            val r = try {
                val db = AndroidDb.get(this)
                today = LocalDate.now(ZoneId.of("Africa/Cairo")).toString()
                db.expiryReport(today)
            } catch (e: Throwable) {
                runOnUiThread {
                    summary.removeAllViews()
                    col.removeAllViews()
                    col.addView(small("مش قادر يقرا الصلاحيات: ${e.message}"))
                }
                return@Thread
            }
            runOnUiThread { paint(r) }
        }.start()
    }

    private fun paint(r: Expiry.Report) {
        report = r
        summary.removeAllViews()
        col.removeAllViews()

        col.addView(TextView(this).apply {
            text = "تقرير الصلاحيات"
            textSize = 20f
            setTextColor(Tokens.textPrimary)
            setTypeface(typeface, Typeface.BOLD)
            setPadding(0, dp(8), 0, dp(4))
        })
        col.addView(small("النهاردة " + dateText(r.today) + " · الأصناف اللي ليها تاريخ انتهاء بس"))

        // **الأربع شرائح في سطر واحد**: العدد والكمية لكل واحدة، من نفس أرقام الصفوف.
        val cards = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (b in r.buckets) {
            cards.addView(card(b), LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply {
                setMargins(dp(2), dp(6), dp(2), dp(6))
            })
        }
        col.addView(cards)

        if (r.count == 0) {
            col.addView(small("مفيش حاجة قربت تنتهي في الـ٩٠ يوم الجايين، ومفيش حاجة منتهية."))
            col.addView(small("الأصناف اللي مالها تاريخ صلاحية ما بتظهرش في التقرير خالص."))
        }
        for (b in r.buckets) {
            if (b.rows.isEmpty()) continue
            col.addView(title(b.label + " · " + b.count + " صنف · كمية " + num(b.qty)))
            for (row in b.rows) {
                col.addView(line(row))
            }
        }
        col.addView(small("الكمية اللي في التقرير هي اللي لسه في التشغيلة بعد البيع — البيع بيصرف من الأقرب انتهاءً الأول."))
        col.addView(small("فتح الشاشة: ${SystemClock.uptimeMillis() - started} مللي"))
    }

    private fun card(b: Expiry.Bucket): LinearLayout {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(8), dp(8), dp(8), dp(8))
            layoutDirection = View.LAYOUT_DIRECTION_RTL
        }
        Tokens.cardify(box)
        box.addView(TextView(this).apply {
            text = b.label
            textSize = 12f
            setTextColor(Tokens.textMuted)
        })
        box.addView(TextView(this).apply {
            text = num(b.qty)
            textSize = 18f
            setTextColor(if (b.key == "expired") Tokens.accent else Tokens.textPrimary)
            setTypeface(typeface, Typeface.BOLD)
        })
        box.addView(TextView(this).apply {
            text = b.count.toString() + " تشغيلة"
            textSize = 11f
            setTextColor(Tokens.textFaint)
        })
        return box
    }

    private fun line(r: Expiry.ReportRow): TextView = TextView(this).apply {
        val unit = r.unit?.takeIf { it.isNotBlank() } ?: ""
        // **علامة الجرد** (ob-113): الرقم اللي مبني على جرد مينا هو ما يتفاجئش بيه — يقول له مصدره.
        val countMark = r.adjustedByCount?.let { " · معدّل بجرد " + dateText(it) } ?: ""
        text = "${r.productName} · كمية ${num(r.left)} $unit · " + dateText(r.expiry) +
            " · " + Expiry.label(r.daysLeft) + (r.supplier?.let { " · " + it } ?: "") + countMark
        textSize = 15f
        setTextColor(if (r.daysLeft < 0) Tokens.accent else Tokens.textBody)
        setPadding(0, dp(6), 0, dp(6))
    }

    private fun title(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 17f
        setTypeface(typeface, Typeface.BOLD)
        setTextColor(Tokens.textPrimary)
        setPadding(0, dp(14), 0, dp(4))
    }

    private fun small(t: String): TextView = TextView(this).apply {
        text = t
        textSize = 13f
        setTextColor(Tokens.textMuted)
        setPadding(0, dp(6), 0, dp(2))
    }

    private fun num(v: Double): String =
        if (v == Math.floor(v) && !v.isInfinite()) v.toLong().toString()
        else String.format(java.util.Locale.US, "%.2f", v)

    /** ورقة التقرير: نفس الصفوف والأرقام اللي على الشاشة — الطباعة والمشاركة بياخدوا منها. */
    private fun html(): String? {
        val r = report ?: return null
        val rows = StringBuilder()
        for (row in r.rows) {
            val unit = row.unit?.takeIf { it.isNotBlank() } ?: ""
            rows.append(
                "<tr><td>" + esc(row.productName) + "</td><td>" + num(row.left) + " " + esc(unit) +
                    "</td><td>" + esc(row.expiry) + "</td><td>" + esc(Expiry.label(row.daysLeft)) +
                    "</td><td>" + esc(row.supplier ?: "") + "</td></tr>"
            )
        }
        val totals = StringBuilder()
        for (b in r.buckets) {
            totals.append("<tr><td>" + esc(b.label) + "</td><td>" + b.count + "</td><td>" + num(b.qty) + "</td></tr>")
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
            <h1>تقرير الصلاحيات</h1>
            <div class="sub">${esc(StoreInfo.name(this))} · النهاردة ${esc(r.today)}</div>
            <table><tr><th>الشريحة</th><th>عدد التشغيلات</th><th>الكمية</th></tr>$totals</table>
            <br>
            <table>
              <tr><th>الصنف</th><th>الكمية المتبقية</th><th>تاريخ الانتهاء</th><th>الباقي</th><th>المورد</th></tr>
              $rows
            </table>
            <div class="sub">الأصناف اللي مالها تاريخ صلاحية مش داخلة في التقرير.</div>
            </body></html>
        """.trimIndent()
    }

    /** المشاركة كـPDF (#118): نفس الورقة، ملف بيتبعت على واتساب أو بريد. */
    private fun sharePdf() {
        val html = html() ?: return
        PdfShare.share(this, html, "تقرير-الصلاحيات")
    }

    private fun print() {
        val html = html() ?: return
        val web = android.webkit.WebView(this)
        web.settings.javaScriptEnabled = false
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
        web.webViewClient = object : android.webkit.WebViewClient() {
            override fun onPageFinished(view: android.webkit.WebView, url: String) {
                val pm = getSystemService(Context.PRINT_SERVICE) as android.print.PrintManager
                pm.print("تقرير الصلاحيات", view.createPrintDocumentAdapter("expiry-report"), null)
            }
        }
    }

    private fun esc(s: String): String = s
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
}
