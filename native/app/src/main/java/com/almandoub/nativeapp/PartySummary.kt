package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.webkit.WebView
import android.webkit.WebViewClient

/**
 * **كشف الحسابات** (٢ يناير ٢٠٢٧): الكود كان جوّه `PartiesActivity` لوحده، والكارت الجديد
 * «الحسابات» محتاج نفس الكشف لكل العملاء والموردين مع بعض — فنقلناه هنا مرة واحدة.
 *
 * مفيش رقم بيتحسب في الملف ده: نفس `pagePartiesFiltered` ونفس `partyTotals` اللي على الشاشة.
 */
object PartySummary {

    /** قسم في الكشف: عنوان + الفلتر اللي بيحدد صفوفه (نفس فلتر الشاشة). */
    data class Section(val label: String, val filter: BackupStore.PartyFilter)

    /**
     * @param share `true` = مشاركة PDF، `false` = طباعة.
     */
    fun output(activity: Activity, db: BackupStore, share: Boolean, sections: List<Section>) {
        Thread {
            val parts = ArrayList<Pair<Section, Pair<List<BackupStore.PartyRow>, Pair<Double, Int>>>>()
            for (s in sections) {
                val rows = ArrayList<BackupStore.PartyRow>()
                try {
                    var off = 0
                    while (true) {
                        val page = db.pagePartiesFiltered(off, 500, s.filter)
                        rows.addAll(page)
                        if (page.size < 500) break
                        off += page.size
                    }
                } catch (ignored: Throwable) {
                }
                val all = try { db.partyTotals(s.filter.kind) } catch (e: Throwable) { 0.0 to 0 }
                parts.add(s to (rows to all))
            }
            val html = html(activity, parts)
            val empty = parts.all { it.second.first.isEmpty() }
            activity.runOnUiThread {
                if (empty) {
                    Tokens.dialog(activity)
                        .setMessage("مفيش أطراف في القايمة دي.")
                        .setPositiveButton("تمام", null)
                        .show()
                    return@runOnUiThread
                }
                if (share) {
                    val name = parts.joinToString("-") { it.first.label }
                    PdfShare.share(activity, html, "كشف-" + name + "-" + java.time.LocalDate.now(BackupStore.CAIRO))
                } else {
                    print(activity, html, parts.joinToString(" و ") { it.first.label })
                }
            }
        }.start()
    }

    private fun print(activity: Activity, html: String, label: String) {
        val web = WebView(activity)
        web.settings.javaScriptEnabled = false
        web.loadDataWithBaseURL(null, html, "text/html", "utf-8", null)
        web.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                val pm = activity.getSystemService(Context.PRINT_SERVICE) as android.print.PrintManager
                pm.print("كشف " + label, view.createPrintDocumentAdapter("accounts"), null)
            }
        }
    }

    /** نفس الورقة القديمة بالحرف، بس بتقبل أكتر من قسم (عملاء + موردين في كشف واحد). */
    fun html(
        activity: Activity,
        parts: List<Pair<Section, Pair<List<BackupStore.PartyRow>, Pair<Double, Int>>>>,
    ): String {
        val body = StringBuilder()
        var grand = 0.0
        var grandCount = 0
        for ((section, data) in parts) {
            val rows = data.first
            val all = data.second
            grand += rows.sumOf { it.balance }
            grandCount += rows.size
            body.append("<h2>").append(esc(section.label)).append("</h2>")
            body.append("<table><tr><th>الاسم</th><th>الهاتف</th><th>الرصيد</th></tr>")
            for (r in rows) {
                body.append("<tr><td>").append(esc(r.name)).append("</td><td>")
                    .append(esc(r.phone?.let { PhoneNumbers.normalize(it) } ?: "")).append("</td><td>")
                    .append(Paper.money(r.balance)).append("</td></tr>")
            }
            body.append("<tr><td colspan=\"2\"><b>إجمالي المعروض (").append(rows.size)
                .append(")</b></td><td><b>").append(Paper.money(rows.sumOf { it.balance }))
                .append("</b></td></tr>")
            // **المعروض والإجمالي الحقيقي**: لو الفلتر شايل صفوف، الورقة بتقول الاتنين.
            if (rows.size != all.second) {
                body.append("<tr><td colspan=\"2\"><b>إجمالي كل ").append(esc(section.label))
                    .append(" (").append(all.second).append(")</b></td><td><b>")
                    .append(Paper.money(all.first)).append("</b></td></tr>")
            }
            body.append("</table>")
        }
        if (parts.size > 1) {
            body.append("<table><tr><td colspan=\"2\"><b>الإجمالي العام (")
                .append(grandCount).append(")</b></td><td><b>").append(Paper.money(grand))
                .append("</b></td></tr></table>")
        }
        return """
            <!DOCTYPE html><html dir="rtl"><head><meta charset="utf-8">
            <style>
              body { font-family: sans-serif; padding: 12px; color: #222; }
              h1 { font-size: 18px; margin: 0 0 2px 0; }
              h2 { font-size: 14px; margin: 14px 0 4px 0; }
              .sub { color: #666; font-size: 12px; margin-bottom: 10px; }
              table { width: 100%; border-collapse: collapse; font-size: 12px; margin-bottom: 8px; }
              th, td { border-bottom: 1px solid #ddd; padding: 5px 4px; text-align: right; }
              th { background: #f4f4f4; }
            </style></head><body>
            <h1>كشف ${esc(parts.joinToString(" و ") { it.first.label })}</h1>
            <div class="sub">${esc(StoreInfo.name(activity))} · ${esc(java.time.LocalDate.now(BackupStore.CAIRO).toString())}</div>
            $body
            </body></html>
        """.trimIndent()
    }

    private fun esc(v: String): String = v
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
}
