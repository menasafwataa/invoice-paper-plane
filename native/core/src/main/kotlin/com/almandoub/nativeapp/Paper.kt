package com.almandoub.nativeapp

/**
 * **بلوك حساب الفاتورة** اللي بيتطبع ويتشارك — نفس الخمس سطور اللي مينا طلبها:
 * الحساب السابق · إجمالي الفاتورة · الإجمالي الكلي (السابق + الفاتورة) · المدفوع · الباقي.
 *
 * الأرقام كلها بتيجي من `InvoiceDetail` (طبقة الرقم الواحد)، والمولّد ده مش بيحسب أي رقم.
 */
object Paper {

    fun money(v: Double): String = String.format(java.util.Locale.US, "%,.2f", v)

    data class Block(
        val previous: Double,
        val invoiceTotal: Double,
        val grandTotal: Double,
        val paid: Double,
        val remaining: Double,
        val overpaid: Double,
    )

    fun blockFor(d: BackupStore.InvoiceDetail): Block {
        val isReturn = d.type == "sale_return" || d.type == "purchase_return"
        val total = d.total
        val grand = Money.round2(d.previousBalance + total)
        val paid = d.paidShown
        val remaining = d.remaining ?: 0.0
        val overpaid = d.overpaid
        return Block(
            previous = d.previousBalance,
            invoiceTotal = total,
            // المرتجع بيتخصم من الحساب، فالإجمالي الكلي بيقل مش بيزيد.
            grandTotal = if (isReturn) Money.round2(d.previousBalance - total) else grand,
            paid = paid,
            remaining = remaining,
            overpaid = overpaid,
        )
    }

    fun typeLabel(type: String): String = when (type) {
        "cash_sale" -> "بيع نقدي"
        "credit_sale" -> "بيع آجل"
        "purchase" -> "مشتريات"
        "sale_return" -> "مرتجع بيع"
        "purchase_return" -> "مرتجع شراء"
        else -> type
    }

    /** نص عادي للمشاركة على واتساب أو أي تطبيق. */
    fun shareText(d: BackupStore.InvoiceDetail, storeName: String): String {
        val b = blockFor(d)
        val sb = StringBuilder()
        if (storeName.isNotBlank()) sb.appendLine(storeName)
        sb.appendLine("فاتورة ${d.number} — ${typeLabel(d.type)}")
        sb.appendLine("الطرف: ${d.partyName}")
        sb.appendLine("التاريخ: ${d.createdAt.take(10)}")
        sb.appendLine()
        if (d.lines.isNotEmpty()) {
            for (l in d.lines) {
                sb.appendLine("${l.productName} · ${fmt(l.qty)} × ${money(l.price)} = ${money(l.total)}")
            }
            sb.appendLine()
        }
        sb.appendLine("الحساب السابق: ${money(b.previous)}")
        sb.appendLine("إجمالي الفاتورة: ${money(b.invoiceTotal)}")
        sb.appendLine("الإجمالي الكلي: ${money(b.grandTotal)}")
        sb.appendLine("المدفوع: ${money(b.paid)}")
        sb.appendLine("الباقي: ${money(b.remaining)}")
        if (d.overpaid > 0.005) {
            sb.appendLine("زيادة مدفوعة: ${money(d.overpaid)}" + overpaidNote(d))
        }
        if (d.balanceAfter != 0.0) sb.appendLine("الرصيد بعد الفاتورة: ${money(d.balanceAfter)}")
        if (d.lines.isNotEmpty() && Math.abs(d.linesTotal - d.total) > 0.01) {
            sb.appendLine("(مجموع البنود ${money(d.linesTotal)} — إجمالي الفاتورة هو المعتمد)")
        }
        return sb.toString()
    }

    /** HTML للطباعة: نفس الأرقام، بتنسيق ورقة. */
    fun printHtml(d: BackupStore.InvoiceDetail, storeName: String): String {
        val b = blockFor(d)
        val rows = StringBuilder()
        for (l in d.lines) {
            rows.append(
                "<tr><td>${esc(l.productName)}</td><td>${fmt(l.qty)}</td><td>${money(l.price)}</td><td>${money(l.total)}</td></tr>"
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
            </style></head><body>
            <h2>${esc(storeName.ifBlank { "فاتورة" })}</h2>
            <div>فاتورة ${esc(d.number)} — ${esc(typeLabel(d.type))}</div>
            <div>الطرف: ${esc(d.partyName)}</div>
            <div>التاريخ: ${d.createdAt.take(10)}</div>
            <table>
              <tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>
              $rows
            </table>
            <table class="totals">
              <tr><td>الحساب السابق</td><td>${money(b.previous)}</td></tr>
              <tr><td>إجمالي الفاتورة</td><td>${money(b.invoiceTotal)}</td></tr>
              <tr><td>الإجمالي الكلي</td><td>${money(b.grandTotal)}</td></tr>
              <tr><td>المدفوع</td><td>${money(b.paid)}</td></tr>
              <tr><td>الباقي</td><td>${money(b.remaining)}</td></tr>
              ${if (d.overpaid > 0.005) "<tr><td>زيادة مدفوعة" + overpaidNote(d) + "</td><td>" + money(d.overpaid) + "</td></tr>" else ""}
              <tr><td>الرصيد بعد الفاتورة</td><td>${money(d.balanceAfter)}</td></tr>
            </table>
            </body></html>
        """.trimIndent()
    }

    /** الزيادة بتتسمّى بس؛ منفعش نقول «فضلت في حسابه» غير لو الرصيد فعلًا خلص موجب. */
    fun overpaidNote(d: BackupStore.InvoiceDetail): String = when {
        d.overpaid <= 0.005 -> ""
        d.balanceAfter > 0.005 -> " (فضلت في حسابه)"
        else -> " (اتخصمت من رصيد سابق)"
    }

    private fun esc(s: String): String =
        s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
}
