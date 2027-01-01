package com.almandoub.nativeapp

/**
 * **ورق الفاتورة**: الطباعة (A4 و٨٠ مم) والمشاركة بتقرا من `accountLines` بس — مصدر واحد
 * للسطور، فمستحيل ورقتين يطلعوا أرقام مختلفة.
 *
 * الأرقام كلها بتيجي من `InvoiceDetail` (طبقة الرقم الواحد)، والمولّد ده مش بيحسب أي رقم.
 */
object Paper {

    /**
     * **الرقم لوحده** بصيغة العرض `6,240.00` — للخانات اللي بتتحوّل لرقم تاني (خانة سعر،
     * بحث، حساب)، لأن رمز العملة جوه خانة بيمنع قراءتها كرقم.
     */
    fun amount(v: Double): String = String.format(java.util.Locale.US, "%,.2f", v)

    /**
     * **الرقم + رمز العملة** `6,240.00 ج.م` — كل رقم مالي في البرنامج بيتكتب من هنا.
     * الرمز من [Currency] (اللي بيتقرا من إعدادات البرنامج)، مش من أي مكان تاني.
     */
    fun money(v: Double): String = amount(v) + Currency.suffix()

    /** رقم أو كود في اتجاه LTR معزول — جوه نص عربي أو جوه HTML. */
    fun ltr(s: String): String = "\u2066" + s + "\u2069"

    /** الكمية كرقم صحيح لو هي كده: ٦ مش ٦٫٠. */
    fun qtyText(v: Double): String =
        if (v == Math.floor(v) && !v.isInfinite()) v.toLong().toString()
        else String.format(java.util.Locale.US, "%.2f", v)

    /**
     * **إجمالي الكمية** = مجموع كميات البنود — مش مستنتج من أي رقم فلوس.
     * البنود اللي كميتها صفر أو سالبة ما بتتحسبش.
     */
    /**
     * **خصم السطر على الورق**: «خصم ١٠٪» أو «خصم ٥٠» جنب السطر، وبس لما يكون فيه خصم فعلًا —
     * فكل فاتورة قديمة أو بلا خصم ورقتها زي ما هي بالحرف.
     */
    fun lineDiscountNote(l: BackupStore.Line): String {
        if (l.discountAmount <= 0.005) return ""
        return if (l.discountKind == "percent") " · خصم " + qtyText(l.discountValue) + "٪"
        else " · خصم " + money(l.discountAmount)
    }

    fun totalQty(d: BackupStore.InvoiceDetail): Double =
        Money.round2(d.lines.sumOf { if (it.qty > 0) it.qty else 0.0 })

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
        val sb = StringBuilder()
        if (storeName.isNotBlank()) sb.appendLine(storeName)
        if (storePhone.isNotBlank()) sb.appendLine("ت: " + ltr(storePhone))
        sb.appendLine("فاتورة " + ltr(if (d.number.isBlank()) "بدون رقم · " + d.id.take(8) else d.number) + " — " + typeLabel(d.type))
        sb.appendLine("الطرف: ${d.partyName}")
        sb.appendLine("التاريخ: ${dateText(d.createdAt)}")
        sb.appendLine()
        if (d.lines.isNotEmpty()) {
            for (l in d.lines) {
                sb.appendLine("${l.productName} · ${fmt(l.qty)} × ${money(l.price)}" + lineDiscountNote(l) + " = ${money(l.total)}")
            }
            sb.appendLine()
        }
        val tq = totalQty(d)
        if (tq > 0) sb.appendLine("إجمالي الكمية: " + qtyText(tq))
        for (l in accountLines(d)) sb.appendLine("${l.label}: ${l.value}")
        if (d.overpaid > 0.005) {
            sb.appendLine("زيادة مدفوعة: ${money(d.overpaid)}" + overpaidNote(d))
        }
        // **الفرق بين البنود والإجمالي ما يتقالش للعميل**: دي ملاحظة داخلية بتظهر على الشاشة بس.
        return sb.toString()
    }

    /** HTML للطباعة: نفس الأرقام، بتنسيق ورقة. */
    fun printHtml(d: BackupStore.InvoiceDetail, storeName: String, storePhone: String = ""): String {
        val rows = StringBuilder()
        for (l in d.lines) {
            rows.append(
                "<tr><td>${esc(l.productName)}${esc(lineDiscountNote(l))}</td><td>${fmt(l.qty)}</td><td>${money(l.price)}</td><td>${money(l.total)}</td></tr>"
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
            ${if (storePhone.isNotBlank()) "<div>ت: <span dir=\"ltr\">" + esc(storePhone) + "</span></div>" else ""}
            <div>فاتورة <span dir=\"ltr\">${esc(if (d.number.isBlank()) "بدون رقم · " + d.id.take(8) else d.number)}</span> — ${esc(typeLabel(d.type))}</div>
            <div>الطرف: ${esc(d.partyName)}</div>
            <div>التاريخ: ${dateText(d.createdAt)}</div>
            <table>
              <tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>
              $rows
            </table>
            ${if (totalQty(d) > 0) "<div class=\"qtytotal\">إجمالي الكمية: " + qtyText(totalQty(d)) + "</div>" else ""}
            <table class="totals">
              ${accountLines(d).joinToString("") { "<tr><td>" + esc(it.label) + "</td><td>" + esc(it.value) + "</td></tr>" }}
              ${if (d.overpaid > 0.005) "<tr><td>زيادة مدفوعة" + overpaidNote(d) + "</td><td>" + money(d.overpaid) + "</td></tr>" else ""}
            </table>
            </body></html>
        """.trimIndent()
    }

    /**
     * **سند على ورقة A4** — نفس سطور السند الحراري (`Receipts.voucher`) بالحرف: الطرف والمبلغ
     * والطريقة وربطه بالفاتورة، وكل الأرقام من `money` واحدة.
     */
    fun voucherHtml(
        v: BackupStore.Voucher,
        storeName: String,
        storePhone: String = "",
        invoiceNumber: String? = null,
    ): String {
        val kind = if (v.direction == "out") "سند صرف" else "سند قبض"
        val number = if (v.number.isBlank()) "بدون رقم" else v.number
        val rows = StringBuilder()
        rows.append("<tr><td>الطرف</td><td>${esc(v.partyName)}</td></tr>")
        rows.append("<tr><td>المبلغ</td><td><b>${money(v.amount)}</b></td></tr>")
        rows.append("<tr><td>الطريقة</td><td>${esc(v.method ?: "نقدي")}</td></tr>")
        if (!invoiceNumber.isNullOrBlank()) {
            rows.append("<tr><td>مربوط بفاتورة</td><td><span dir=\"ltr\">${esc(invoiceNumber)}</span></td></tr>")
        }
        return """
            <html dir="rtl"><head><meta charset="utf-8">
            <style>
              @page { size: A4; margin: 12mm; }
              body { font-family: sans-serif; font-size: 13px; color: #000; }
              h2 { margin: 0 0 6px 0; }
              table { width: 100%; border-collapse: collapse; margin-top: 10px; }
              td { border-bottom: 1px solid #ccc; padding: 5px; text-align: right; }
            </style></head><body>
            <h2>${esc(storeName.ifBlank { "سند" })}</h2>
            ${if (storePhone.isNotBlank()) "<div>ت: <span dir=\"ltr\">" + esc(storePhone) + "</span></div>" else ""}
            <div>$kind <span dir=\"ltr\">${esc(number)}</span></div>
            <div>التاريخ: ${esc(dateText(v.createdAt))}</div>
            <table>$rows</table>
            <div style="margin-top:10px">شكرًا لتعاملكم معنا</div>
            </body></html>
        """.trimIndent()
    }

    /**
     * **إيصال حراري ٨٠ مم**: عرض الورق اللي المندوب شايله، نفس أرقام الورقة A4 بالحرف —
     * الاتنين بيقروا من `accountLines`، فمستحيل يختلفوا.
     */
    fun thermalHtml(d: BackupStore.InvoiceDetail, storeName: String, storePhone: String = ""): String {
        val items = StringBuilder()
        for (l in d.lines) {
            items.append("<tr><td class=\"n\">${esc(l.productName)}</td>")
            items.append("<td class=\"q\">${fmt(l.qty)} × ${money(l.price)}${esc(lineDiscountNote(l))}</td>")
            items.append("<td class=\"t\">${money(l.total)}</td></tr>")
        }
        val lines = accountLines(d).joinToString("") {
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
            <h1>${esc(storeName.ifBlank { "فاتورة" })}</h1>
            ${if (storePhone.isNotBlank()) "<div class=\"meta\">ت: <span dir=\"ltr\">" + esc(storePhone) + "</span></div>" else ""}
            <div class=\"doc\">فاتورة ${esc(if (d.number.isBlank()) "بدون رقم" else d.number)} — ${esc(typeLabel(d.type))}</div>
            <div class=\"doc\">${esc(d.partyName)} · ${esc(dateText(d.createdAt))}</div>
            <hr>
            <table>$items</table>
            ${if (totalQty(d) > 0) "<div class=\"doc\">إجمالي الكمية: " + qtyText(totalQty(d)) + "</div>" else ""}
            <hr>
            <table>${accountLines(d).let { list ->
                list.joinToString("") { line ->
                    val last = line === list.last()
                    "<tr" + (if (last) " class=\"last\"" else "") + "><td class=\"l\">" + esc(line.label) + "</td><td class=\"v\">" + esc(line.value) + "</td></tr>"
                }
            }}</table>
            ${if (d.overpaid > 0.005) "<hr><table><tr><td class=\"l\">زيادة مدفوعة</td><td class=\"v\">" + money(d.overpaid) + "</td></tr></table>" else ""}
            <hr>
            <div class=\"foot\">شكرًا لتعاملكم معنا</div>
            </body></html>
        """.trimIndent()
    }

    /** **كشف حساب مطبوع**: الافتتاحي، الحركات بالترتيب، والرصيد بعد كل حركة، وآخر سطر الرصيد. */
    fun statementHtml(
        st: BackupStore.Statement,
        storeName: String,
        storePhone: String = "",
        from: String? = null,
        to: String? = null,
    ): String {
        val rows = StringBuilder()
        // **الرصيد الافتتاحي أول سطر** — الرقم اللي الكشف بيبدأ منه، مش حاشية تحت الجدول.
        if (Math.abs(st.opening) > 0.004) {
            rows.append("<tr><td>—</td><td>رصيد افتتاحي</td><td></td><td>${money(st.opening)}</td></tr>")
        }
        for (r in st.rows) {
            // **الرقم في اتجاه LTR** وإلا «ق-00658» بيتقلب «00658-ق» جوه نص عربي.
            val num = if (r.number.isBlank()) "" else " <span dir=\"ltr\">" + esc(r.number) + "</span>"
            val label = if (r.isVoucher) "سند$num" else "${esc(r.label)}$num"
            rows.append(
                "<tr><td>${esc(r.date)}</td><td>$label</td><td>${money(r.effect)}</td><td>${money(r.running)}</td></tr>"
            )
        }
        val period = if (from != null && to != null) "<div>الفترة: ${esc(dateText(from))} — ${esc(dateText(to))}</div>" else ""
        return """
            <html dir="rtl"><head><meta charset="utf-8">
            <style>
              @page { size: A4; margin: 12mm; }
              body { font-family: sans-serif; font-size: 12px; color: #000; }
              h2 { margin: 0 0 4px 0; }
              table { width: 100%; border-collapse: collapse; margin-top: 6px; }
              th, td { border-bottom: 1px solid #bbb; padding: 3px 4px; text-align: right; }
              .sum { margin-top: 8px; font-size: 13px; }
              .sum div { display: flex; justify-content: space-between; padding: 2px 0; }
            </style></head><body>
            <h2>${esc(storeName.ifBlank { "كشف حساب" })}</h2>
            ${if (storePhone.isNotBlank()) "<div>ت: <span dir=\"ltr\">" + esc(storePhone) + "</span></div>" else ""}
            <div>كشف حساب: ${esc(st.name)} — ${if (st.kind == "supplier") "مورد" else "عميل"}</div>
            <div>تاريخ الطباعة: ${esc(dateText(java.time.Instant.now().toString()))}</div>
            $period
            <table>
              <tr><th>التاريخ</th><th>الحركة</th><th>المبلغ</th><th>الرصيد</th></tr>
              $rows
            </table>
            <div class="sum">
              <div><span>رصيد سابق</span><span>${money(st.opening)}</span></div>
              ${if (st.taxTotal != 0.0) "<div><span>ضريبة القيمة المضافة</span><span>" + money(st.taxTotal) + "</span></div>" else ""}
              <div><span>إجمالي مدين (الفترة)</span><span>${money(st.debit)}</span></div>
              <div><span>إجمالي دائن (الفترة)</span><span>${money(st.credit)}</span></div>
              <div><span>الصافي (الفترة)</span><span>${money(st.net)}</span></div>
              <div><span>الرصيد الحالي</span><span>${money(st.closing)}</span></div>
            </div>
            </body></html>
        """.trimIndent()
    }

    /**
     * **كشف الحساب على الورق الحراري (٨٠ مم)**: نفس أرقام كشف A4 بالحرف — من نفس `Statement`،
     * فمستحيل ورقتين يطلعوا أرقام مختلفة. الفترة تنطبق هنا زي هناك.
     */
    fun statementThermalHtml(
        st: BackupStore.Statement,
        storeName: String,
        storePhone: String = "",
        from: String? = null,
        to: String? = null,
    ): String {
        val rows = StringBuilder()
        if (Math.abs(st.opening) > 0.004) {
            rows.append("<tr><td>—</td><td class=\"l\">رصيد سابق</td><td class=\"v\">${money(st.opening)}</td></tr>")
        }
        for (r in st.rows) {
            val num = if (r.number.isBlank()) "" else " <span dir=\"ltr\">" + esc(r.number) + "</span>"
            val label = if (r.isVoucher) "سند$num" else "${esc(r.label)}$num"
            rows.append(
                "<tr><td>${esc(r.date)}</td><td class=\"l\">$label</td><td class=\"v\">${money(r.effect)}</td></tr>"
            )
        }
        val period = if (from != null || to != null) {
            "<div class=\"meta\">الفترة: " + esc(if (from != null) dateText(from) else "البداية") +
                " — " + esc(if (to != null) dateText(to) else "اليوم") + "</div>"
        } else ""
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
              .l { text-align: right; }
              .v { text-align: left; white-space: nowrap; width: 22mm; }
              .sum td { font-weight: bold; border-top: 0.3mm solid #000; }
            </style></head><body>
            <h1>${esc(storeName.ifBlank { "كشف حساب" })}</h1>
            ${if (storePhone.isNotBlank()) "<div class=\"meta\">ت: <span dir=\"ltr\">" + esc(storePhone) + "</span></div>" else ""}
            <div class="doc">كشف حساب: ${esc(st.name)} — ${if (st.kind == "supplier") "مورد" else "عميل"}</div>
            $period
            <div class="meta">${esc(dateText(java.time.Instant.now().toString()))}</div>
            <table>
              <tr><td>التاريخ</td><td class="l">الحركة</td><td class="v">المبلغ</td></tr>
              $rows
            </table>
            <table>
              <tr class="sum"><td>رصيد سابق</td><td class="v">${money(st.opening)}</td></tr>
              <tr><td>مدين</td><td class="v">${money(st.debit)}</td></tr>
              <tr><td>دائن</td><td class="v">${money(st.credit)}</td></tr>
              <tr><td>الصافي</td><td class="v">${money(st.net)}</td></tr>
              <tr class="sum"><td>الرصيد</td><td class="v">${money(st.closing)}</td></tr>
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
        // **إشارة الإجمالي زي ما هي**: فيه فواتير إجماليها سالب (تسوية/خصم) — طرحها بالقيمة
        // المطلقة كان بيخلي «المدفوع» يطلع سالب على مستند بيع.
        val invoiceTotal = d.total
        // **الضريبة سطر لوحدها فوق الإجمالي**: «اجمالي الفاتورة» = البنود بعد الخصم والإضافات،
        // وبعدها سطر الضريبة (لو فيه)، واللي بعدهما هو «الاجمالي» اللي الحساب ماشي عليه.
        val tax = Money.round2(d.taxAmount)
        val goods = Money.round2(invoiceTotal - tax)
        val grand = Money.round2(d.previousBalance + if (isReturn) -invoiceTotal else invoiceTotal)
        val prevSide = sideWord(d.previousBalance, purchase)
        val curSide = sideWord(d.balanceAfter, purchase)
        fun fig(v: Double, side: String): String = money(if (side.isEmpty()) v else Math.abs(v))
        // **المدفوع مشتقّ من السطور التانية**: السابق + الفاتورة − الحالي. كده الخمسة سطور
        // بتقفل على أي فاتورة، والمدفوع بيشمل السندات اللي اتخصمت على المستند ده.
        val paidLine = Money.round2(d.previousBalance + (if (isReturn) -Math.abs(invoiceTotal) else invoiceTotal) - d.balanceAfter)
        // **فاتورة بلا طرف مالهاش حساب**: ما ينفعش نطبع «الحساب السابق 0.00» و«الحالي 0.00».
        if (d.partyId == null) {
            val out = ArrayList<AccountLine>()
            out.add(AccountLine("اجمالي الفاتورة", money(Math.abs(goods))))
            if (tax != 0.0) out.add(AccountLine("ضريبة القيمة المضافة", money(Math.abs(tax))))
            out.add(AccountLine(if (paidLine < -0.004) "ردّ كاش" else "المدفوع", money(Math.abs(paidLine))))
            out.add(AccountLine("الباقي", money(Math.max(d.remaining ?: 0.0, 0.0))))
            return out
        }
        val out = ArrayList<AccountLine>()
        out.add(AccountLine("الحساب السابق" + if (prevSide.isEmpty()) "" else " $prevSide", fig(d.previousBalance, prevSide)))
        out.add(AccountLine("اجمالي الفاتورة", money(Math.abs(goods))))
        // **السطر ما يظهرش خالص لو النسبة صفر** (قرار مينا): الشركة اللي مش بتتعامل بالضريبة
        // ورقها زي ما هو بالحرف، مفيش سطر زيادة ولا صفر.
        if (tax != 0.0) out.add(AccountLine("ضريبة القيمة المضافة", money(Math.abs(tax))))
        out.add(AccountLine("الاجمالي", fig(grand, prevSide)))
        out.add(AccountLine(if (paidLine < -0.004) "ردّ كاش" else "المدفوع", money(Math.abs(paidLine))))
        out.add(AccountLine("الحساب الحالي" + if (curSide.isEmpty()) "" else " $curSide", fig(d.balanceAfter, curSide)))
        return out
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
