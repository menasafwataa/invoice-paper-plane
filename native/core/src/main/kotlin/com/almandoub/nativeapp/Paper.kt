package com.almandoub.nativeapp

/**
 * **ورق الفاتورة**: الطباعة (A4 و٨٠ مم) والمشاركة بتقرا من `accountLines` بس — مصدر واحد
 * للسطور، فمستحيل ورقتين يطلعوا أرقام مختلفة.
 *
 * الأرقام كلها بتيجي من `InvoiceDetail` (طبقة الرقم الواحد)، والمولّد ده مش بيحسب أي رقم.
 *
 * **القالب** ([PaperTemplate]) هو اللي بيحدد ترتيب السطور وإظهارها وحجم الخط والمحاذاة —
 * وكل المخرجات (A4 · حراري · مشاركة · كشف · سند) بتقرا من نفس القالب. الافتراضي بيرجّع
 * الورقة اللي كانت بتطلع بالحرف قبل القالب، فمستخدم ما لمسش حاجة ما بيشوفش أي فرق.
 */
object Paper {

    /** كل اللي الورقة محتاجاه من بره المستند: المحل واللوجو والقالب. */
    data class Ctx(
        val storeName: String,
        val storePhone: String = "",
        val storeAddress: String = "",
        val logoDataUri: String? = null,
        val partyPhone: String = "",
        val template: PaperTemplate = PaperTemplate.DEFAULT,
    )

    fun money(v: Double): String = String.format(java.util.Locale.US, "%,.2f", v)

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

    // ————————————————————— أجزاء الورقة المشتركة —————————————————————

    private fun px(v: Double): String =
        if (v == Math.floor(v)) v.toInt().toString() else String.format(java.util.Locale.US, "%.1f", v)

    private fun logoHtml(ctx: Ctx, cls: String): String {
        val uri = ctx.logoDataUri
        if (uri.isNullOrBlank()) return ""
        return "<div class=\"" + cls + "\"><img src=\"" + uri + "\" alt=\"\"></div>\n"
    }

    /** سطر «ت: …» و«العنوان: …» — بيتطبعوا بس لو فيه حاجة تتطبع. */
    private fun contactLines(ctx: Ctx, divOpen: String = "<div>", divClose: String = "</div>\n"): String {
        val sb = StringBuilder()
        if (ctx.storeAddress.isNotBlank()) sb.append(divOpen).append(esc(ctx.storeAddress)).append(divClose)
        if (ctx.storePhone.isNotBlank()) {
            sb.append(divOpen).append("ت: <span dir=\"ltr\">").append(esc(ctx.storePhone)).append("</span>").append(divClose)
        }
        return sb.toString()
    }

    private fun docLine(d: BackupStore.InvoiceDetail, divOpen: String = "<div>", divClose: String = "</div>\n"): String =
        divOpen + "فاتورة " + (if (divOpen.contains("class")) "" else "<span dir=\"ltr\">") +
            esc(if (d.number.isBlank()) "بدون رقم · " + d.id.take(8) else d.number) +
            (if (divOpen.contains("class")) "" else "</span>") +
            " — " + esc(typeLabel(d.type)) + divClose

    private fun partyLine(d: BackupStore.InvoiceDetail, ctx: Ctx, divOpen: String = "<div>", divClose: String = "</div>\n"): String {
        val phone = ctx.partyPhone
        val tail = if (phone.isBlank()) "" else " · ت: <span dir=\"ltr\">" + esc(phone) + "</span>"
        return divOpen + "الطرف: " + esc(d.partyName) + tail + divClose
    }

    private fun dateLine(d: BackupStore.InvoiceDetail, divOpen: String = "<div>", divClose: String = "</div>\n"): String =
        divOpen + "التاريخ: " + dateText(d.createdAt) + divClose

    /** حمولة الـQR: رقم المستند والتاريخ والإجمالي والمحل — نص بيقراه أي ماسح، من غير إنترنت. */
    fun qrPayload(d: BackupStore.InvoiceDetail, ctx: Ctx): String {
        val sb = StringBuilder()
        if (ctx.storeName.isNotBlank()) sb.append(ctx.storeName).append('\n')
        sb.append("فاتورة ").append(if (d.number.isBlank()) d.id.take(8) else d.number).append('\n')
        sb.append(dateText(d.createdAt)).append('\n')
        if (d.partyName.isNotBlank()) sb.append(d.partyName).append('\n')
        sb.append("الإجمالي ").append(money(d.total))
        return sb.toString()
    }

    /** الرمز نفسه — SVG من موديولات، بيطبع حاد على أي مقاس. */
    fun qrSvg(d: BackupStore.InvoiceDetail, ctx: Ctx, modulePx: Int): String {
        val code = Qr.encode(qrPayload(d, ctx)) ?: return ""
        return "<div class=\"qr\">" + code.svg(modulePx) + "</div>\n"
    }

    private fun signatureBlock(): String =
        "<div class=\"sign\">التوقيع: ............................</div>\n"

    private fun notesBlock(d: BackupStore.InvoiceDetail): String =
        if (d.notes.isNullOrBlank()) "" else "<div class=\"notes\">ملاحظات: " + esc(d.notes!!) + "</div>\n"

    /** خلية الصنف: الكود تحت الاسم لو موجود والقالب بيظهره. */
    private fun itemCell(l: BackupStore.Line, tpl: PaperTemplate): String {
        val name = esc(l.productName)
        val code = l.code
        if (!tpl.shows(PaperTemplate.ITEM_CODE) || code.isNullOrBlank()) return name
        return "<div>" + name + "</div><div class=\"code\">" + esc(code) + "</div>"
    }

    /** نص عادي للمشاركة على واتساب أو أي تطبيق. */
    fun shareText(d: BackupStore.InvoiceDetail, storeName: String, storePhone: String = ""): String =
        shareText(d, Ctx(storeName, storePhone))

    fun shareText(d: BackupStore.InvoiceDetail, ctx: Ctx): String {
        val tpl = ctx.template
        val sb = StringBuilder()
        var itemsWritten = false
        for (key in tpl.sections()) {
            when (key) {
                PaperTemplate.STORE -> if (ctx.storeName.isNotBlank()) sb.appendLine(ctx.storeName)
                PaperTemplate.CONTACT -> {
                    if (ctx.storeAddress.isNotBlank()) sb.appendLine(ctx.storeAddress)
                    if (ctx.storePhone.isNotBlank()) sb.appendLine("ت: " + ltr(ctx.storePhone))
                }
                PaperTemplate.DOC -> sb.appendLine(
                    "فاتورة " + ltr(if (d.number.isBlank()) "بدون رقم · " + d.id.take(8) else d.number) + " — " + typeLabel(d.type)
                )
                PaperTemplate.PARTY -> {
                    val phone = ctx.partyPhone
                    sb.appendLine("الطرف: ${d.partyName}" + (if (phone.isBlank()) "" else " · " + ltr(phone)))
                }
                PaperTemplate.DATE -> {
                    sb.appendLine("التاريخ: ${dateText(d.createdAt)}")
                    sb.appendLine()
                }
                PaperTemplate.ITEMS -> if (d.lines.isNotEmpty()) {
                    for (l in d.lines) {
                        val code = if (tpl.shows(PaperTemplate.ITEM_CODE) && !l.code.isNullOrBlank()) "[" + l.code + "] " else ""
                        sb.appendLine("$code${l.productName} · ${fmt(l.qty)} × ${money(l.price)} = ${money(l.total)}")
                    }
                    sb.appendLine()
                    itemsWritten = true
                }
                PaperTemplate.QTY -> {
                    val tq = totalQty(d)
                    if (tq > 0) sb.appendLine("إجمالي الكمية: " + qtyText(tq))
                }
                PaperTemplate.BALANCE -> for (l in accountLines(d)) sb.appendLine("${l.label}: ${l.value}")
                PaperTemplate.NOTES -> if (!d.notes.isNullOrBlank()) sb.appendLine("ملاحظات: " + d.notes)
                PaperTemplate.SIGNATURE -> sb.appendLine("التوقيع: ............................")
                else -> Unit
            }
        }
        // **الفرق بين البنود والإجمالي ما يتقالش للعميل**: دي ملاحظة داخلية بتظهر على الشاشة بس.
        if (d.overpaid > 0.005) {
            sb.appendLine("زيادة مدفوعة: ${money(d.overpaid)}" + overpaidNote(d))
        }
        if (!itemsWritten && d.lines.isNotEmpty()) sb.appendLine()
        return sb.toString()
    }

    /** HTML للطباعة: نفس الأرقام، بتنسيق ورقة. */
    fun printHtml(d: BackupStore.InvoiceDetail, storeName: String, storePhone: String = ""): String =
        printHtml(d, Ctx(storeName, storePhone))

    fun printHtml(d: BackupStore.InvoiceDetail, ctx: Ctx): String {
        val tpl = ctx.template
        val rows = StringBuilder()
        for (l in d.lines) {
            rows.append(
                "<tr><td>" + itemCell(l, tpl) + "</td><td>${fmt(l.qty)}</td><td>${money(l.price)}</td><td>${money(l.total)}</td></tr>"
            )
        }
        val align = tpl.alignCss()
        // **سطر واحد بيتكتب في مكانه من الترتيب** — نفس اللوب لكل المخرجات.
        val body = StringBuilder()
        for (key in tpl.sections()) {
            when (key) {
                PaperTemplate.LOGO -> body.append(logoHtml(ctx, "logo"))
                PaperTemplate.STORE -> body.append("<h2>" + esc(ctx.storeName.ifBlank { "فاتورة" }) + "</h2>\n")
                PaperTemplate.CONTACT -> body.append(contactLines(ctx))
                PaperTemplate.DOC -> body.append(docLine(d))
                PaperTemplate.PARTY -> body.append(partyLine(d, ctx))
                PaperTemplate.DATE -> body.append(dateLine(d))
                PaperTemplate.ITEMS -> body.append("""
                    <table>
                      <tr><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr>
                      $rows
                    </table>
                """.trimIndent() + "\n")
                PaperTemplate.QTY -> if (totalQty(d) > 0)
                    body.append("<div class=\"qtytotal\">إجمالي الكمية: " + qtyText(totalQty(d)) + "</div>\n")
                PaperTemplate.BALANCE -> body.append("""
                    <table class="totals">
                      ${accountLines(d).joinToString("") { "<tr><td>" + esc(it.label) + "</td><td>" + esc(it.value) + "</td></tr>" }}
                    </table>
                """.trimIndent() + "\n")
                PaperTemplate.NOTES -> body.append(notesBlock(d))
                PaperTemplate.SIGNATURE -> body.append(signatureBlock())
                PaperTemplate.QR -> body.append(qrSvg(d, ctx, 4))
            }
        }
        return """
<html dir="rtl"><head><meta charset="utf-8">
<style>
  body { font-family: sans-serif; font-size: ${px(tpl.bodyPx(PaperKind.A4))}px; text-align: $align; }
  h2 { margin: 0 0 6px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border-bottom: 1px solid #ccc; padding: 4px; text-align: $align; }
  .totals td { font-weight: bold; border: none; padding: 2px 4px; }
  .logo img { max-height: 60px; max-width: 60%; }
  .code { font-size: 0.8em; color: #555; }
  .notes { margin-top: 8px; }
  .sign { margin-top: 14px; }
  .qr { margin-top: 8px; }
</style></head><body>
${body}</body></html>
""".trimIndent()
    }

    /**
     * **إيصال حراري ٨٠ مم**: عرض الورق اللي المندوب شايله، نفس أرقام الورقة A4 بالحرف —
     * الاتنين بيقروا من `accountLines`، فمستحيل يختلفوا.
     */
    fun thermalHtml(d: BackupStore.InvoiceDetail, storeName: String, storePhone: String = ""): String =
        thermalHtml(d, Ctx(storeName, storePhone))

    fun thermalHtml(d: BackupStore.InvoiceDetail, ctx: Ctx): String {
        val tpl = ctx.template
        val items = StringBuilder()
        for (l in d.lines) {
            items.append("<tr><td class=\"n\">" + itemCell(l, tpl) + "</td>")
            items.append("<td class=\"q\">${fmt(l.qty)} × ${money(l.price)}</td>")
            items.append("<td class=\"t\">${money(l.total)}</td></tr>")
        }
        val body = StringBuilder()
        val order = tpl.sections()
        var i = 0
        while (i < order.size) {
            when (val key = order[i]) {
                PaperTemplate.LOGO -> body.append(logoHtml(ctx, "logo"))
                PaperTemplate.STORE -> body.append("<h1>" + esc(ctx.storeName.ifBlank { "فاتورة" }) + "</h1>\n")
                PaperTemplate.CONTACT -> body.append(contactLines(ctx, "<div class=\"meta\">"))
                PaperTemplate.DOC -> body.append(
                    "<div class=\"doc\">فاتورة " + esc(if (d.number.isBlank()) "بدون رقم" else d.number) +
                        " — " + esc(typeLabel(d.type)) + "</div>\n"
                )
                PaperTemplate.PARTY -> {
                    // **الطرف والتاريخ على سطر واحد** في الإيصال الحراري (مساحة الورق) —
                    // ولو واحد منهم اتخبى، اللي فاضل بيتطبع لوحده.
                    val nextIsDate = i + 1 < order.size && order[i + 1] == PaperTemplate.DATE
                    if (nextIsDate) {
                        body.append("<div class=\"doc\">" + esc(d.partyName) + " · " + esc(dateText(d.createdAt)) + "</div>\n")
                        i++
                    } else {
                        body.append("<div class=\"doc\">" + esc(d.partyName) + "</div>\n")
                    }
                }
                PaperTemplate.DATE -> body.append("<div class=\"doc\">" + esc(dateText(d.createdAt)) + "</div>\n")
                PaperTemplate.ITEMS -> body.append("<hr>\n<table>$items</table>\n")
                PaperTemplate.QTY -> if (totalQty(d) > 0)
                    body.append("<div class=\"doc\">إجمالي الكمية: " + qtyText(totalQty(d)) + "</div>\n")
                PaperTemplate.BALANCE -> {
                    val lines = accountLines(d).let { list ->
                        list.joinToString("") { line ->
                            val last = line === list.last()
                            "<tr" + (if (last) " class=\"last\"" else "") + "><td class=\"l\">" + esc(line.label) + "</td><td class=\"v\">" + esc(line.value) + "</td></tr>"
                        }
                    }
                    body.append("<hr>\n<table>$lines</table>\n")
                    if (d.overpaid > 0.005) {
                        body.append(
                            "<hr><table><tr><td class=\"l\">زيادة مدفوعة</td><td class=\"v\">" + money(d.overpaid) + "</td></tr></table>\n"
                        )
                    }
                }
                PaperTemplate.NOTES -> body.append(notesBlock(d))
                PaperTemplate.SIGNATURE -> body.append(signatureBlock())
                PaperTemplate.QR -> body.append(qrSvg(d, ctx, 3))
            }
            i++
        }
        val align = tpl.alignCss()
        // **مقاسات الحراري الافتراضية زي ما هي بالحرف** (١١ · ١٤ · ١٠ · ١٢ · ٩)، والقالب بيضربها في معامل حجم الخط.
        val f = tpl.bodyPx(PaperKind.THERMAL) / 11.0
        return """
<html dir="rtl"><head><meta charset="utf-8">
<style>
  @page { size: 80mm auto; margin: 2mm; }
  body { font-family: sans-serif; font-size: ${px(11.0 * f)}px; color: #000; margin: 0; padding: 0 2mm; box-sizing: border-box; text-align: $align; }
  h1 { font-size: ${px(14.0 * f)}px; margin: 0 0 1mm 0; text-align: center; }
  .meta { font-size: ${px(10.0 * f)}px; text-align: center; }
  .doc { font-size: ${px(11.0 * f)}px; margin: 0.5mm 0; }
  table { width: 100%; border-collapse: collapse; }
  td { padding: 0.4mm 0; vertical-align: top; }
  .n { text-align: right; }
  .q { text-align: left; white-space: nowrap; font-size: ${px(10.0 * f)}px; width: 24mm; }
  .t { text-align: left; white-space: nowrap; width: 16mm; }
  .l { text-align: right; }
  .v { text-align: left; white-space: nowrap; width: 22mm; }
  .last td { font-weight: bold; font-size: ${px(12.0 * f)}px; }
  hr { border: none; border-top: 1px dashed #000; margin: 1mm 0; }
  .foot { font-size: ${px(9.0 * f)}px; text-align: center; margin-top: 1mm; }
  .logo img { max-height: 16mm; max-width: 70%; }
  .logo { text-align: center; }
  .code { font-size: 0.85em; }
  .notes { font-size: 0.95em; }
  .sign { margin-top: 2mm; }
  .qr { text-align: center; margin-top: 2mm; }
</style></head><body>
${body}<hr>
<div class="foot">شكرًا لتعاملكم معنا</div>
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
    ): String = statementHtml(st, Ctx(storeName, storePhone), from, to)

    fun statementHtml(st: BackupStore.Statement, ctx: Ctx, from: String? = null, to: String? = null): String {
        val tpl = ctx.template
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
        val period = if (from != null && to != null) "<div>الفترة: ${esc(dateText(from))} — ${esc(dateText(to))}</div>\n" else ""
        val head = StringBuilder()
        for (key in tpl.sections()) {
            when (key) {
                PaperTemplate.LOGO -> head.append(logoHtml(ctx, "logo"))
                PaperTemplate.STORE -> head.append("<h2>" + esc(ctx.storeName.ifBlank { "كشف حساب" }) + "</h2>\n")
                PaperTemplate.CONTACT -> head.append(contactLines(ctx))
                PaperTemplate.PARTY -> head.append(
                    "<div>كشف حساب: " + esc(st.name) + " — " + (if (st.kind == "supplier") "مورد" else "عميل") + "</div>\n"
                )
                PaperTemplate.DATE -> head.append("<div>تاريخ الطباعة: " + esc(dateText(java.time.Instant.now().toString())) + "</div>\n")
            }
        }
        val sign = if (tpl.shows(PaperTemplate.SIGNATURE)) signatureBlock() else ""
        val align = tpl.alignCss()
        val sf = tpl.bodyPx(PaperKind.STATEMENT) / 12.0
        return """
<html dir="rtl"><head><meta charset="utf-8">
<style>
  @page { size: A4; margin: 12mm; }
  body { font-family: sans-serif; font-size: ${px(12.0 * sf)}px; color: #000; text-align: $align; }
  h2 { margin: 0 0 4px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 6px; }
  th, td { border-bottom: 1px solid #bbb; padding: 3px 4px; text-align: $align; }
  .sum { margin-top: 8px; font-size: ${px(13.0 * sf)}px; }
  .sum div { display: flex; justify-content: space-between; padding: 2px 0; }
  .logo img { max-height: 60px; max-width: 60%; }
  .sign { margin-top: 14px; }
</style></head><body>
${head}$period<table>
  <tr><th>التاريخ</th><th>الحركة</th><th>المبلغ</th><th>الرصيد</th></tr>
  $rows
</table>
<div class="sum">
  <div><span>الرصيد الافتتاحي</span><span>${money(st.opening)}</span></div>
  <div><span>الرصيد الحالي</span><span>${money(st.closing)}</span></div>
</div>
$sign</body></html>
""".trimIndent()
    }

    /**
     * **سند قبض/صرف مطبوع**: نفس رأس الورقة (لوجو · اسم المحل · العنوان والتليفون · التوقيع)
     * ونفس القالب، والجسم بيت السند: الطرف والمبلغ وطريقة الدفع والتاريخ.
     */
    fun voucherHtml(v: BackupStore.Voucher, ctx: Ctx, linkedInvoiceNumber: String? = null): String {
        val tpl = ctx.template
        val kind = if (v.direction == "out") "سند صرف" else "سند قبض"
        val head = StringBuilder()
        for (key in tpl.sections()) {
            when (key) {
                PaperTemplate.LOGO -> head.append(logoHtml(ctx, "logo"))
                PaperTemplate.STORE -> head.append("<h2>" + esc(ctx.storeName.ifBlank { kind }) + "</h2>\n")
                PaperTemplate.CONTACT -> head.append(contactLines(ctx))
                PaperTemplate.DOC -> head.append(
                    "<div>" + kind + " <span dir=\"ltr\">" + esc(if (v.number.isBlank()) "بدون رقم" else v.number) + "</span></div>\n"
                )
                PaperTemplate.PARTY -> head.append("<div>الطرف: " + esc(v.partyName) + "</div>\n")
                PaperTemplate.DATE -> head.append("<div>التاريخ: " + dateText(v.createdAt) + "</div>\n")
            }
        }
        val rows = StringBuilder()
        rows.append("<tr><td>المبلغ</td><td>" + money(v.amount) + "</td></tr>")
        rows.append("<tr><td>طريقة الدفع</td><td>" + esc(v.method ?: "نقدي") + "</td></tr>")
        if (!linkedInvoiceNumber.isNullOrBlank()) {
            rows.append("<tr><td>على فاتورة</td><td><span dir=\"ltr\">" + esc(linkedInvoiceNumber) + "</span></td></tr>")
        }
        val notes = if (tpl.shows(PaperTemplate.NOTES) && !v.partyName.isBlank()) "" else ""
        val sign = if (tpl.shows(PaperTemplate.SIGNATURE)) signatureBlock() else ""
        val align = tpl.alignCss()
        return """
<html dir="rtl"><head><meta charset="utf-8">
<style>
  @page { size: A4; margin: 12mm; }
  body { font-family: sans-serif; font-size: ${px(tpl.bodyPx(PaperKind.VOUCHER))}px; color: #000; text-align: $align; }
  h2 { margin: 0 0 6px 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border-bottom: 1px solid #ccc; padding: 4px; text-align: $align; }
  .logo img { max-height: 60px; max-width: 60%; }
  .sign { margin-top: 14px; }
</style></head><body>
${head}<table>$rows</table>
$notes$sign</body></html>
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
        val grand = Money.round2(d.previousBalance + if (isReturn) -invoiceTotal else invoiceTotal)
        val prevSide = sideWord(d.previousBalance, purchase)
        val curSide = sideWord(d.balanceAfter, purchase)
        fun fig(v: Double, side: String): String = money(if (side.isEmpty()) v else Math.abs(v))
        // **المدفوع مشتقّ من السطور التانية**: السابق + الفاتورة − الحالي. كده الخمسة سطور
        // بتقفل على أي فاتورة، والمدفوع بيشمل السندات اللي اتخصمت على المستند ده.
        val paidLine = Money.round2(d.previousBalance + (if (isReturn) -Math.abs(invoiceTotal) else invoiceTotal) - d.balanceAfter)
        // **فاتورة بلا طرف مالهاش حساب**: ما ينفعش نطبع «الحساب السابق 0.00» و«الحالي 0.00».
        if (d.partyId == null) {
            return listOf(
                AccountLine("اجمالي الفاتورة", money(Math.abs(invoiceTotal))),
                AccountLine(if (paidLine < -0.004) "ردّ كاش" else "المدفوع", money(Math.abs(paidLine))),
                AccountLine("الباقي", money(Math.max(d.remaining ?: 0.0, 0.0))),
            )
        }
        return listOf(
            AccountLine("الحساب السابق" + if (prevSide.isEmpty()) "" else " $prevSide", fig(d.previousBalance, prevSide)),
            AccountLine("اجمالي الفاتورة", money(Math.abs(invoiceTotal))),
            AccountLine("الاجمالي", fig(grand, prevSide)),
            AccountLine(if (paidLine < -0.004) "ردّ كاش" else "المدفوع", money(Math.abs(paidLine))),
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
