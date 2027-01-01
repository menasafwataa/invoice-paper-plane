package com.almandoub.nativeapp

/**
 * **ورق الطلبية وعرض السعر**: نفس شكل ورق الفاتورة (A4 و٨٠ مم ونص المشاركة)، بس من غير سطور
 * الحساب — لأن المستند ده مش بيمسّ رصيد ولا مخزون.
 *
 * الأرقام كلها من `DocStore.Doc` (المخزَّن)، وصيغة الفلوس والكمية من `Paper` — نفس الدالة اللي
 * الفاتورة بتستخدمها، فمستحيل ورقتين في البرنامج يكتبوا الرقم بشكلين.
 */
object DocumentPaper {

    fun statusLabel(status: String): String = when (status) {
        "done" -> "اتحوّلت لفاتورة"
        "canceled" -> "ملغية"
        else -> "مفتوحة"
    }

    private fun esc(s: String): String =
        s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    private fun numberText(d: DocStore.Doc): String =
        if (d.number.isBlank()) "بدون رقم · " + d.id.take(8) else d.number

    /**
     * **سطور الإجمالي بأسمائها**: الخصم، وبعده كل إضافة باسمها (توصيل · تحميل · **ضريبة**)،
     * وبعدهم الإجمالي — نفس أسماء اللي هتتحوّل للفاتورة، فالورقة ما تقولش «إضافات» على حاجة اسمها ضريبة.
     */
    private fun totals(d: DocStore.Doc): List<Paper.AccountLine> {
        val out = ArrayList<Paper.AccountLine>()
        out.add(Paper.AccountLine("مجموع البنود", Paper.money(d.linesTotal)))
        if (Math.abs(d.discount) > 0.004) out.add(Paper.AccountLine("الخصم", Paper.money(d.discount)))
        for (e in d.extras) {
            if (Math.abs(e.amount) < 0.004) continue
            out.add(Paper.AccountLine(e.name.ifBlank { "إضافات" }, Paper.money(e.amount)))
        }
        out.add(Paper.AccountLine("الإجمالي", Paper.money(d.total)))
        return out
    }

    /** نص المشاركة: نفس ترتيب الورق، ومن غير أي وعد أو رقم حساب. */
    fun shareText(d: DocStore.Doc, storeName: String, storePhone: String = ""): String {
        val sb = StringBuilder()
        if (storeName.isNotBlank()) sb.appendLine(storeName)
        if (storePhone.isNotBlank()) sb.appendLine("ت: " + Paper.ltr(storePhone))
        sb.appendLine(d.kind.label + " " + Paper.ltr(numberText(d)) + " — " + statusLabel(d.status))
        if (d.partyName.isNotBlank()) sb.appendLine("الطرف: " + d.partyName)
        sb.appendLine("التاريخ: " + dateText(d.createdAt))
        if (!d.deliveryDate.isNullOrBlank()) sb.appendLine("التسليم: " + dateText(d.deliveryDate))
        sb.appendLine()
        for (l in d.lines) {
            sb.appendLine(l.productName + " · " + Paper.qtyText(l.qty) + " × " + Paper.money(l.price) + " = " + Paper.money(l.total))
        }
        sb.appendLine()
        if (d.qtyTotal > 0) sb.appendLine("إجمالي الكمية: " + Paper.qtyText(d.qtyTotal))
        for (l in totals(d)) sb.appendLine(l.label + ": " + l.value)
        if (!d.notes.isNullOrBlank()) {
            sb.appendLine()
            sb.appendLine("ملاحظات: " + d.notes)
        }
        if (!d.invoiceNumber.isNullOrBlank()) sb.appendLine("اتحوّل لفاتورة " + Paper.ltr(d.invoiceNumber))
        return sb.toString()
    }

    fun printHtml(d: DocStore.Doc, storeName: String, storePhone: String = ""): String {
        val rows = StringBuilder()
        for (l in d.lines) {
            rows.append(
                "<tr><td>${esc(l.productName)}</td><td>${Paper.qtyText(l.qty)}</td><td>${Paper.money(l.price)}</td><td>${Paper.money(l.total)}</td></tr>"
            )
        }
        return """
            <html dir="rtl"><head><meta charset="utf-8">
            <style>
              body { font-family: sans-serif; font-size: 13px; }
              h2 { margin: 0 0 6px 0; }
              table { width: 100%; border-collapse: collapse; margin-top: 8px; }
              th, td { border-bottom: 1px solid #ccc; padding: 4px; text-align: right; }
              .totals td { font-weight: bold; border: none; padding: 2px 4px; }
              .note { margin-top: 10px; font-size: 11px; color: #444; }
            </style></head><body>
            <h2>${esc(storeName.ifBlank { d.kind.label })}</h2>
            ${if (storePhone.isNotBlank()) "<div>ت: <span dir=\"ltr\">" + esc(storePhone) + "</span></div>" else ""}
            <div>${esc(d.kind.label)} <span dir="ltr">${esc(numberText(d))}</span> — ${esc(statusLabel(d.status))}</div>
            <div>الطرف: ${esc(d.partyName)}</div>
            <div>التاريخ: ${dateText(d.createdAt)}</div>
            ${if (!d.deliveryDate.isNullOrBlank()) "<div>التسليم: " + dateText(d.deliveryDate) + "</div>" else ""}
            <table>
              <tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>
              $rows
            </table>
            ${if (d.qtyTotal > 0) "<div>إجمالي الكمية: " + Paper.qtyText(d.qtyTotal) + "</div>" else ""}
            <table class="totals">
              ${totals(d).joinToString("") { "<tr><td>" + esc(it.label) + "</td><td>" + esc(it.value) + "</td></tr>" }}
            </table>
            ${if (!d.notes.isNullOrBlank()) "<div class=\"note\">ملاحظات: " + esc(d.notes) + "</div>" else ""}
            <div class="note">${esc(footer(d))}</div>
            </body></html>
        """.trimIndent()
    }

    /** إيصال ٨٠ مم: نفس أرقام الورقة، بنفس شكل إيصال الفاتورة. */
    fun thermalHtml(d: DocStore.Doc, storeName: String, storePhone: String = ""): String {
        val items = StringBuilder()
        for (l in d.lines) {
            items.append("<tr><td class=\"n\">${esc(l.productName)}</td>")
            items.append("<td class=\"q\">${Paper.qtyText(l.qty)} × ${Paper.money(l.price)}</td>")
            items.append("<td class=\"t\">${Paper.money(l.total)}</td></tr>")
        }
        val totalRows = totals(d).joinToString("") {
            "<tr><td class=\"l\">${esc(it.label)}</td><td class=\"v\">${esc(it.value)}</td></tr>"
        }
        return """
            <html dir="rtl"><head><meta charset="utf-8">
            <style>
              @page { size: 80mm auto; margin: 2mm; }
              body { font-family: sans-serif; font-size: 11px; color: #000; margin: 0; padding: 0 2mm; box-sizing: border-box; }
              h1 { font-size: 14px; margin: 0 0 1mm 0; text-align: center; }
              .meta { font-size: 10px; text-align: center; }
              .doc { font-size: 11px; margin: 0.5mm 0; }
              table { width: 100%; border-collapse: collapse; }
              td { padding: 0.4mm 0; vertical-align: top; }
              .n { text-align: right; }
              .q { text-align: left; white-space: nowrap; font-size: 10px; width: 24mm; }
              .t { text-align: left; white-space: nowrap; width: 16mm; }
              .l { text-align: right; }
              .v { text-align: left; white-space: nowrap; width: 22mm; }
              .last td { font-weight: bold; font-size: 12px; }
              hr { border: none; border-top: 1px dashed #000; margin: 1mm 0; }
              .foot { font-size: 9px; text-align: center; margin-top: 1mm; }
            </style></head><body>
            <h1>${esc(storeName.ifBlank { d.kind.label })}</h1>
            ${if (storePhone.isNotBlank()) "<div class=\"meta\">ت: <span dir=\"ltr\">" + esc(storePhone) + "</span></div>" else ""}
            <div class="doc">${esc(d.kind.label)} ${esc(numberText(d))} — ${esc(statusLabel(d.status))}</div>
            <div class="doc">${esc(d.partyName)} · ${esc(dateText(d.createdAt))}</div>
            ${if (!d.deliveryDate.isNullOrBlank()) "<div class=\"doc\">التسليم: " + esc(dateText(d.deliveryDate)) + "</div>" else ""}
            <hr>
            <table>$items</table>
            ${if (d.qtyTotal > 0) "<div class=\"doc\">إجمالي الكمية: " + Paper.qtyText(d.qtyTotal) + "</div>" else ""}
            <hr>
            <table>$totalRows</table>
            <hr>
            <div class="foot">${esc(footer(d))}</div>
            </body></html>
        """.trimIndent()
    }

    /** **السطر اللي بيقول الحقيقة**: المستند ده مش فاتورة، والأرقام ما اتحركتش. */
    fun footer(d: DocStore.Doc): String =
        if (!d.invoiceNumber.isNullOrBlank()) "اتحوّل لفاتورة " + d.invoiceNumber
        else "ده مش فاتورة — الحساب والمخزون ما بيتحركوش غير لما يتحوّل لفاتورة"
}
