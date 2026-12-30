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
    fun shareText(d: BackupStore.InvoiceDetail, storeName: String, storePhone: String = ""): String {
        val b = blockFor(d)
        val sb = StringBuilder()
        if (storeName.isNotBlank()) sb.appendLine(storeName)
        if (storePhone.isNotBlank()) sb.appendLine("ت: $storePhone")
        sb.appendLine("فاتورة ${if (d.number.isBlank()) "بدون رقم · " + d.id.take(8) else d.number} — ${typeLabel(d.type)}")
        sb.appendLine("الطرف: ${d.partyName}")
        sb.appendLine("التاريخ: ${dateText(d.createdAt)}")
        sb.appendLine()
        if (d.lines.isNotEmpty()) {
            for (l in d.lines) {
                sb.appendLine("${l.productName} · ${fmt(l.qty)} × ${money(l.price)} = ${money(l.total)}")
            }
            sb.appendLine()
        }
        for (l in accountLines(d)) sb.appendLine("${l.label}: ${l.value}")
        if (d.overpaid > 0.005) {
            sb.appendLine("زيادة مدفوعة: ${money(d.overpaid)}" + overpaidNote(d))
        }
        // **الفرق بين البنود والإجمالي ما يتقالش للعميل**: دي ملاحظة داخلية بتظهر على الشاشة بس.
        return sb.toString()
    }

    /** HTML للطباعة: نفس الأرقام، بتنسيق ورقة. */
    fun printHtml(d: BackupStore.InvoiceDetail, storeName: String, storePhone: String = ""): String {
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
            ${if (storePhone.isNotBlank()) "<div>ت: " + esc(storePhone) + "</div>" else ""}
            <div>فاتورة ${esc(if (d.number.isBlank()) "بدون رقم · " + d.id.take(8) else d.number)} — ${esc(typeLabel(d.type))}</div>
            <div>الطرف: ${esc(d.partyName)}</div>
            <div>التاريخ: ${dateText(d.createdAt)}</div>
            <table>
              <tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>
              $rows
            </table>
            <table class="totals">
              ${accountLines(d).joinToString("") { "<tr><td>" + esc(it.label) + "</td><td>" + esc(it.value) + "</td></tr>" }}
              ${if (d.overpaid > 0.005) "<tr><td>زيادة مدفوعة" + overpaidNote(d) + "</td><td>" + money(d.overpaid) + "</td></tr>" else ""}
            </table>
            </body></html>
        """.trimIndent()
    }

    /**
     * **الزيادة رايحة فين؟** الرصيد بعد الفاتورة هو اللي بيقول:
     * - لسه عليه فلوس (موجب) → الزيادة اتخصمت من رصيده السابق.
     * - الرصيد بقى صفر أو سالب → الزيادة فضلت في حسابه (رصيد له).
     * - وكان عليه رصيد قبلها أكبر من الزيادة؟ تبقى غطّت جزء والفضل فضل في حسابه.
     */
    /** الاتجاه على الورق: الورقة بتتقرا من الطرف التاني — «(عليكم)» اللي عليه، «(لكم)» اللي ليه. */
    fun sideWord(amount: Double, purchaseSide: Boolean): String {
        if (Math.abs(amount) < 0.004) return ""
        val owedToShop = if (purchaseSide) amount < 0 else amount > 0
        return if (owedToShop) "(عليكم)" else "(لكم)"
    }

    data class AccountLine(val label: String, val value: String)

    /**
     * **الخمسة سطور اللي مينا بيعتمدها** (ورق برنامجه القديم، ٣٠ ديسمبر ٢٠٢٦):
     * الحساب السابق (عليكم) · اجمالي الفاتورة · الاجمالي · المدفوع · الحساب الحالي (عليكم).
     * نفس السطور بنفس الأسماء والترتيب على الشاشة والورق والمشاركة — مفيش سادس ولا اسم تاني.
     * الرقم جنب كلمة الاتجاه بيتكتب مطلق (الكلمة هي اللي بتقول الناحية).
     */
    fun accountLines(d: BackupStore.InvoiceDetail): List<AccountLine> {
        val purchase = d.type == "purchase" || d.type == "purchase_return"
        val isReturn = d.type == "sale_return" || d.type == "purchase_return"
        val invoiceTotal = Math.abs(d.total)
        val grand = Money.round2(d.previousBalance + if (isReturn) -invoiceTotal else invoiceTotal)
        val prevSide = sideWord(d.previousBalance, purchase)
        val curSide = sideWord(d.balanceAfter, purchase)
        fun fig(v: Double, side: String): String = money(if (side.isEmpty()) v else Math.abs(v))
        // **فاتورة بلا طرف مالهاش حساب**: ما ينفعش نطبع «الحساب السابق 0.00» و«الحالي 0.00».
        if (d.partyId == null) {
            return listOf(
                AccountLine("اجمالي الفاتورة", money(invoiceTotal)),
                AccountLine("المدفوع", money(d.paidShown)),
                AccountLine("الباقي", money(Math.max(d.remaining ?: 0.0, 0.0))),
            )
        }
        return listOf(
            AccountLine("الحساب السابق" + if (prevSide.isEmpty()) "" else " $prevSide", fig(d.previousBalance, prevSide)),
            AccountLine("اجمالي الفاتورة", money(invoiceTotal)),
            AccountLine("الاجمالي", fig(grand, prevSide)),
            AccountLine("المدفوع", money(d.paidShown)),
            AccountLine("الحساب الحالي" + if (curSide.isEmpty()) "" else " $curSide", fig(d.balanceAfter, curSide)),
        )
    }

    fun overpaidNote(d: BackupStore.InvoiceDetail): String {
        if (d.overpaid <= 0.005) return ""
        return when {
            d.balanceAfter > 0.005 -> " (اتخصمت من رصيد سابق)"
            d.previousBalance > 0.005 -> {
                val covered = Math.min(d.previousBalance, d.overpaid)
                val left = Money.round2(d.overpaid - covered)
                if (left > 0.005) " (غطّت ${money(covered)} من رصيد سابق، و${money(left)} فضلت في حسابه)"
                else " (اتخصمت من رصيد سابق)"
            }
            else -> " (فضلت في حسابه)"
        }
    }

    private fun esc(s: String): String =
        s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
}
