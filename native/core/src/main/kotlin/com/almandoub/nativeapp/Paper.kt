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

    /** كل اللي الورقة محتاجاه من بره المستند: المحل واللوجو والقالب. */
    data class Ctx(
        val storeName: String,
        val storePhone: String = "",
        val storeAddress: String = "",
        val logoDataUri: String? = null,
        val partyPhone: String = "",
        val template: PaperTemplate = PaperTemplate.DEFAULT,
    )


    /** رقم أو كود في اتجاه LTR معزول — جوه نص عربي أو جوه HTML. */
    fun ltr(s: String): String = "\u2066" + s + "\u2069"

    /** الكمية كرقم صحيح لو هي كده: ٦ مش ٦٫٠. */
    fun qtyText(v: Double): String =
        if (v == Math.floor(v) && !v.isInfinite()) v.toLong().toString()
        else String.format(java.util.Locale.US, "%.2f", v)

    /**
     * **الكمية بشكل واحد في كل الشاشات**: «٤ كرتونة و٦ حبة» — من مستويات وحدة الصنف
     * ([BackupStore.units]). القايمة والكارت وسطر «المتاح» في الفاتورة كلهم بيعرضوا بنفس
     * الشكل، لأن الرقم بالوحدة الصغرى واللافتة بوحدة السطر كانوا بيعملوا «٥٤ كرتونة» وهي
     * ٥٤ حبة (معامل ١٢). مفيش حساب فلوس هنا — تفكيك كمية للعرض بس.
     */
    fun qtyWithUnits(qty: Double, levels: List<BackupStore.ProductUnit>, baseUnit: String? = null): String {
        if (levels.size <= 1 || Math.abs(qty) < 0.0005) {
            val unit = levels.firstOrNull()?.name ?: baseUnit?.takeIf { it.isNotBlank() } ?: ""
            return "${qtyText(qty)} $unit".trim()
        }
        val negative = qty < 0
        var rem = Math.abs(qty)
        val parts = ArrayList<String>()
        for (level in levels.sortedByDescending { it.factor }) {
            if (level.factor <= 1.0) continue
            val count = Math.floor(rem / level.factor + 1e-9)
            if (count >= 1.0) {
                parts.add(qtyText(count) + " " + level.name)
                rem -= count * level.factor
            }
        }
        if (rem > 0.0005 || parts.isEmpty()) {
            val base = levels.firstOrNull()?.name ?: baseUnit ?: ""
            parts.add(qtyText(rem) + (if (base.isBlank()) "" else " $base"))
        }
        val text = parts.joinToString(" و")
        return if (negative) "-" + text else text
    }

    /**
     * **إجمالي الكمية** = مجموع كميات البنود — مش مستنتج من أي رقم فلوس.
     * البنود اللي كميتها صفر أو سالبة ما بتتحسبش.
     */
    /**
     * **خصم السطر على الورق**: «خصم ١٠٪» أو «خصم ٥٠» جنب السطر، وبس لما يكون فيه خصم فعلًا —
     * فكل فاتورة قديمة أو بلا خصم ورقتها زي ما هي بالحرف.
     */
    /**
     * **التوفير من عروض الكميات** (ob-95): مجموع خصومات العروض المطبقة على البنود.
     * الهدايا (سطر بسعر صفر) مالها قيمة محفوظة على السطر، فمش بنخترع لها رقم — بتتعدّ لوحدها.
     */
    fun promoSaved(d: BackupStore.InvoiceDetail): Double = Money.round2(
        // **رقم العرض نفسه** (`promo_saved`)، مش خصم السطر: تعديل الخصم بإيد المستخدم بعد
        // ما العرض اتطبق ما يزوّدش «التوفير من العروض».
        d.lines.filter { !it.promoName.isNullOrBlank() }.sumOf { it.promoSaved },
    )

    /** **هدايا العروض**: قطع السطور اللي سعرها صفر وجايه من عرض. */
    fun promoGiftQty(d: BackupStore.InvoiceDetail): Double = Money.round2(
        d.lines.filter { !it.promoName.isNullOrBlank() && it.price == 0.0 && it.qty > 0 }.sumOf { it.qty },
    )

    /**
     * **سعر الوحدة اللي الضرب بتاعه صح** (ob-111e).
     *
     * «٣ × ٣٣٫٣٤ = ١٠٠٫٠٠» غلط — ٣ × ٣٣٫٣٤ = ١٠٠٫٠٢، وأي عميل بيضرب بالآلة هيطلع رقم غير
     * المكتوب. السعر المخزّن ٣٣٫٣٣٥، فبنطبع الدقة اللي تخلي الضرب يطابق إجمالي السطر (٣ خانات
     * لو احتاج). لو مفيش دقة تظبطه (كمية بكسر مش بينضبط)، بنرجّع `null` والسطر بيتطبع بالكمية
     * والإجمالي من غير «× السعر» — **مفيش رقم محسوب بيتغيّر**، العرض بس.
     */
    fun unitPriceText(qty: Double, price: Double, total: Double): String? {
        val qtyShown = fmt(qty).replace(",", "").toDoubleOrNull() ?: return null
        for (dec in intArrayOf(2, 3)) {
            val shown = String.format(java.util.Locale.US, "%,.${dec}f", price)
            val parsed = shown.replace(",", "").toDoubleOrNull() ?: continue
            if (Money.round2(qtyShown * parsed) == Money.round2(total)) return shown + Currency.suffix()
        }
        return null
    }

    fun lineDiscountNote(l: BackupStore.Line): String {
        // **اسم عرض الكمية على الورق** (ob-95): البيانات محفوظة على البند من أول يوم ومحدش
        // كان بيعرضها — الورقة كانت بتطلع من غير سبب الخصم ولا كلمة «هدية».
        val promo = l.promoName?.takeIf { it.isNotBlank() }?.let { " · " + it } ?: ""
        if (l.discountAmount <= 0.005) return promo
        return (if (l.discountKind == "percent") " · خصم " + qtyText(l.discountValue) + "٪"
        else " · خصم " + money(l.discountAmount)) + promo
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

    /** ملاحظة موجهة للعميل، منفصلة عن الملاحظات الداخلية وتظهر دائمًا آخر الورقة. */
    private fun footerNoteBlock(d: BackupStore.InvoiceDetail): String {
        val note = d.footerNote?.trim().orEmpty()
        if (note.isBlank()) return ""
        return "<div class=\"footer-note\">ملاحظة: " + esc(note).replace("\n", "<br>") + "</div>\n"
    }

    /** خلية الصنف: الكود تحت الاسم لو موجود والقالب بيظهره. */
    private fun itemCell(l: BackupStore.Line, tpl: PaperTemplate): String {
        val name = esc(l.productName)
        val code = l.code
        if (!tpl.shows(PaperTemplate.ITEM_CODE) || code.isNullOrBlank()) return name
        return "<div>" + name + "</div><div class=\"code\">" + esc(code) + "</div>"
    }

    /** نص عادي للمشاركة على واتساب أو أي تطبيق. */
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
                        // **الضرب المطبوع لازم يطلع صح** (ob-111e).
                        val priceText = unitPriceText(l.qty, l.price, l.total)
                        val body = if (priceText == null) {
                            "$code${l.productName} · ${fmt(l.qty)} = ${money(l.total)}"
                        } else {
                            "$code${l.productName} · ${fmt(l.qty)} × $priceText = ${money(l.total)}"
                        }
                        sb.appendLine(body + lineDiscountNote(l))
                    }
                    // **سطر التوفير** (ob-95): يظهر بس لو في عرض اتطبق فعلًا.
                    val saved = promoSaved(d)
                    val gifts = promoGiftQty(d)
                    if (saved > 0.005 || gifts > 0.0) {
                        sb.appendLine(
                            "وفّرت في الفاتورة دي " +
                                (if (saved > 0.005) money(saved) + " من عروض الكميات" else "") +
                                (if (gifts > 0.0) (if (saved > 0.005) " و" else "") + qtyText(gifts) + " هدية" else ""),
                        )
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
        d.footerNote?.trim()?.takeIf { it.isNotBlank() }?.let {
            if (sb.isNotEmpty() && !sb.endsWith("\n\n")) sb.appendLine()
            sb.appendLine("ملاحظة: " + it)
        }
        return sb.toString()
    }

    /**
     * **ورقة A4/A5 بتصميم المستخدم** (اختيار مينا، ١ يناير ٢٠٢٧): شريط أسود فوق فيه اسم المحل،
     * وتحته نوع المستند والتاريخ، وبعدين البنود، وبلوك الحساب في مستطيل وآخره سطر أسود.
     *
     * **مفيش رقم بيتحسب هنا**: كل الأرقام من `accountLines` · `money` · `totalQty` زي كل الورق التاني.
     * وترتيب السطور والإظهار من [PaperTemplate] زي ما هو — الشريط بيطلع في مكان أول سطر فيه.
     */
    fun printHtml(d: BackupStore.InvoiceDetail, ctx: Ctx): String {
        val tpl = ctx.template
        val align = tpl.alignCss()
        val sections = tpl.sections()
        val acc = accountLines(d)
        // **سطر «الأصناف» = مجموع عمود «الإجمالي» بالحرف** (عيب ٤٣): كان بياخد رقم «اجمالي الفاتورة»
        // بعد خصم الفاتورة والإضافات، فعمود على الورق مجموعه ٥٠٠ كان السطر مكتوب فيه ٤٧٠.
        // الخصم والإضافات مكانهم بلوك الحساب تحت، والضريبة كمان — الجدول بيعرض بنود بس.
        val goodsValue = money(d.subtotal)

        // ——— الشريط الأسود: المحل (واللوجو) يمين · نوع المستند وتاريخه شمال ———
        val bandRight = StringBuilder()
        val bandLeft = StringBuilder()
        val sub = StringBuilder()
        for (k in sections) when (k) {
            PaperTemplate.LOGO -> bandRight.append(logoHtml(ctx, "logo"))
            PaperTemplate.STORE -> bandRight.append("<h2>" + esc(ctx.storeName.ifBlank { "فاتورة" }) + "</h2>\n")
            PaperTemplate.DOC -> bandLeft.append(docLine(d))
            PaperTemplate.DATE -> bandLeft.append(dateLine(d))
            PaperTemplate.CONTACT -> sub.append(contactLines(ctx))
            PaperTemplate.PARTY -> sub.append(partyLine(d, ctx))
            PaperTemplate.QTY -> if (totalQty(d) > 0)
                sub.append("<div class=\"qtytotal\">إجمالي الكمية: " + qtyText(totalQty(d)) + "</div>\n")
            else -> Unit
        }
        val bandHtml =
            if (bandRight.isEmpty() && bandLeft.isEmpty()) ""
            else "<div class=\"band\"><div class=\"right\">" + bandRight + "</div><div class=\"side\">" + bandLeft + "</div></div>\n"
        val subHtml = if (sub.isEmpty()) "" else "<div class=\"sub\">" + sub + "</div>\n"

        val rows = StringBuilder()
        var ix = 0
        for (l in d.lines) {
            ix++
            rows.append(
                "<tr><td class=\"ix\">" + ix + "</td><td class=\"item\">" + itemCell(l, tpl) + esc(lineDiscountNote(l)) +
                    "</td><td class=\"q\">" + fmt(l.qty) + "</td><td class=\"p\">" + (unitPriceText(l.qty, l.price, l.total) ?: money(l.price)) +
                    "</td><td class=\"t\">" + money(l.total) + "</td></tr>"
            )
        }
        val itemsHtml = """
            <table class="items">
              <tr><th class="ix">م</th><th>الصنف</th><th class="q">الكمية</th><th class="p">السعر</th><th class="t">الإجمالي</th></tr>
              $rows
              <tr class="sum"><td></td><td>الأصناف</td><td></td><td></td><td class="t">$goodsValue</td></tr>
            </table>
        """.trimIndent() + "\n"

        // **سطر التوفير على الورق** (ob-95) — نفس كلام الشاشة، وبيختفي لو مفيش عرض.
        val promoSavedNote = if (promoSaved(d) > 0.005 || promoGiftQty(d) > 0.0) {
            "<div class=\"sub\">وفّرت في الفاتورة دي " +
                (if (promoSaved(d) > 0.005) money(promoSaved(d)) + " من عروض الكميات" else "") +
                (if (promoGiftQty(d) > 0.0) (if (promoSaved(d) > 0.005) " و" else "") + qtyText(promoGiftQty(d)) + " هدية" else "") +
                "</div>\n"
        } else ""

        // ——— بلوك الحساب: مستطيل بحدود، وآخر سطر (الحساب الحالي) أسود بنص أبيض ———
        val balRows = StringBuilder()
        for (i in acc.indices) {
            val line = acc[i]
            val cls = if (i == acc.lastIndex) "row last" else "row"
            balRows.append("<div class=\"" + cls + "\"><span>" + esc(line.label) + "</span><span>" + esc(line.value) + "</span></div>\n")
        }
        val balHtml = "<div class=\"bal\">" + balRows + "</div>\n"

        val headerKeys = listOf(PaperTemplate.LOGO, PaperTemplate.STORE, PaperTemplate.DOC, PaperTemplate.DATE)
        val subKeys = listOf(PaperTemplate.CONTACT, PaperTemplate.PARTY, PaperTemplate.QTY)
        val body = StringBuilder()
        var bandDone = false
        var subDone = false
        for (key in sections) {
            if (!bandDone && headerKeys.contains(key)) {
                body.append(bandHtml)
                bandDone = true
            }
            if (!subDone && subKeys.contains(key)) {
                body.append(subHtml)
                subDone = true
            }
            when (key) {
                // **سطر التوفير على A4 كمان** (ob-111f): `promoSavedNote` كانت بتتحسب وخلاص —
                // متغير ميت — فورقة A4 ما كانتش بتطبع «وفّرت» برضه، مش الحراري بس.
                PaperTemplate.ITEMS -> body.append(itemsHtml).append(promoSavedNote)
                PaperTemplate.BALANCE -> body.append(balHtml)
                PaperTemplate.NOTES -> body.append(notesBlock(d))
                PaperTemplate.SIGNATURE -> body.append(signatureBlock())
                PaperTemplate.QR -> body.append(qrSvg(d, ctx, 4))
                else -> Unit
            }
        }
        return """
<html dir="rtl"><head><meta charset="utf-8">
<style>
  /* الخلفيات بتتطبع على الورق: من غير السطرين دول الطابعة بتشيل الشريط الأسود وتطلع ورقة بيضا. */
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { font-family: sans-serif; font-size: ${px(tpl.bodyPx(PaperKind.A4))}px; text-align: $align; color: #000; margin: 0; }
  .band { background: #000; color: #fff; padding: 14px 16px; display: flex; justify-content: space-between; align-items: flex-start; }
  .band .right { min-width: 0; }
  .band h2 { margin: 0; font-size: 17px; font-weight: 700; color: #fff; }
  .band .side { text-align: left; font-size: 12px; line-height: 1.7; }
  .band .logo img { max-height: 40px; max-width: 160px; background: #fff; padding: 2px; }
  .sub { padding: 10px 16px 0; font-size: 11.5px; color: #333; }
  table.items { width: 100%; border-collapse: collapse; margin-top: 8px; }
  table.items th { font-size: 10.5px; font-weight: 700; color: #000; text-align: start; padding: 6px; border-bottom: 2px solid #000; }
  table.items td { padding: 6px; font-size: 11.5px; border-bottom: 1px solid #e2e2e2; }
  table.items tr:nth-child(odd) td { background: #f4f4f4; }
  table.items tr.sum td { background: #ececec; font-weight: 700; border-bottom: 2px solid #000; }
  table.items .q, table.items .p, table.items .t { text-align: left; white-space: nowrap; width: 88px; }
  table.items .ix { width: 26px; color: #888; text-align: center; }
  .bal { width: 55%; margin: 16px 0 0 auto; border: 1px solid #000; border-radius: 4px; overflow: hidden; }
  .bal .row { display: flex; justify-content: space-between; padding: 6px 10px; font-size: 11.5px; border-bottom: 1px solid #e0e0e0; }
  .bal .row.last { background: #000; color: #fff; font-weight: 700; border-bottom: none; }
  .logo img { max-height: 60px; max-width: 60%; }
  .code { font-size: 0.8em; color: #555; }
  .notes { margin-top: 8px; }
  .footer-note { margin-top: 8px; white-space: normal; }
  .sign { margin-top: 14px; }
  .qr { margin-top: 8px; }
</style></head><body>
${body}${footerNoteBlock(d)}</body></html>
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
    fun thermalHtml(d: BackupStore.InvoiceDetail, ctx: Ctx): String {
        val tpl = ctx.template
        val items = StringBuilder()
        for (l in d.lines) {
            items.append("<tr><td class=\"n\">" + itemCell(l, tpl) + "</td>")
            val priceText = unitPriceText(l.qty, l.price, l.total)
            items.append(
                (if (priceText == null) "<td class=\"q\">${fmt(l.qty)}"
                else "<td class=\"q\">${fmt(l.qty)} × $priceText") + esc(lineDiscountNote(l)) + "</td>",
            )
            items.append("<td class=\"t\">${money(l.total)}</td></tr>")
        }
        // **سطر التوفير على الحراري** (ob-111f): كان على A4 والمشاركة والشاشة وبس — والحراري هو
        // الورق اللي بيتطبع كل يوم، فالعميل بياخد الخصم من غير ما يعرف إنه وفّر.
        if (promoSaved(d) > 0.005 || promoGiftQty(d) > 0.0) {
            items.append(
                "<tr><td class=\"n\" colspan=\"2\">وفّرت في الفاتورة دي " +
                    (if (promoSaved(d) > 0.005) money(promoSaved(d)) + " من عروض الكميات" else "") +
                    (if (promoGiftQty(d) > 0.0) (if (promoSaved(d) > 0.005) " و" else "") + qtyText(promoGiftQty(d)) + " هدية" else "") +
                    "</td><td class=\"t\"></td></tr>",
            )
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
  .footer-note { font-size: ${px(10.0 * f)}px; margin-top: 1mm; white-space: normal; }
  .logo img { max-height: 16mm; max-width: 70%; }
  .logo { text-align: center; }
  .code { font-size: 0.85em; }
  .notes { font-size: 0.95em; }
  .sign { margin-top: 2mm; }
  .qr { text-align: center; margin-top: 2mm; }
</style></head><body>
${body}${footerNoteBlock(d)}<hr>
<div class="foot">شكرًا لتعاملكم معنا</div>
</body></html>
""".trimIndent()
    }

    /** **كشف حساب مطبوع**: الافتتاحي، الحركات بالترتيب، والرصيد بعد كل حركة، وآخر سطر الرصيد. */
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
        // **سطور الفترة** — بيانات مش سطور قالب: بتتحط جوه قسم «سطور الفترة»، وظاهرة افتراضيًا
        // بنفس شكل الورقة الحالية بالحرف.
        val sumBlock = if (true) {
            "\n  <div><span>رصيد سابق</span><span>" + money(st.opening) + "</span></div>" +
                (if (st.taxTotal != 0.0) "\n  <div><span>ضريبة القيمة المضافة</span><span>" + money(st.taxTotal) + "</span></div>" else "") +
                "\n  <div><span>إجمالي مدين (الفترة)</span><span>" + money(st.debit) + "</span></div>" +
                "\n  <div><span>إجمالي دائن (الفترة)</span><span>" + money(st.credit) + "</span></div>" +
                "\n  <div><span>الصافي (الفترة)</span><span>" + money(st.net) + "</span></div>" +
                "\n  <div><span>الرصيد الحالي</span><span>" + money(st.closing) + "</span></div>\n"
        } else ""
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
<div class="sum">$sumBlock</div>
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
     * - لسه عليه فلوس (موجب) إلى الزيادة اتخصمت من رصيده السابق.
     * - الرصيد بقى صفر أو سالب إلى الزيادة فضلت في حسابه (رصيد له).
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
        // **المدفوع مشتقّ من السطور التانية**: السابق + الفاتورة - الحالي. كده الخمسة سطور
        // بتقفل على أي فاتورة، والمدفوع بيشمل السندات اللي اتخصمت على المستند ده.
        val paidLine = Money.round2(d.previousBalance + (if (isReturn) -Math.abs(invoiceTotal) else invoiceTotal) - d.balanceAfter)
        // **فاتورة بلا طرف مالهاش حساب**: ما ينفعش نطبع «الحساب السابق 0.00» و«الحالي 0.00».
        if (d.partyId == null) {
            val out = ArrayList<AccountLine>()
            // **فاتورة بلا طرف**: نفس الأسماء، والفاتورة شاملة الضريبة برضه.
            out.add(AccountLine("اجمالي الفاتورة", money(Math.abs(invoiceTotal))))
            out.add(AccountLine(if (paidLine < -0.004) "ردّ كاش" else "المدفوع", money(Math.abs(paidLine))))
            out.add(AccountLine("الباقي", money(Math.max(d.remaining ?: 0.0, 0.0))))
            return out
        }
        val out = ArrayList<AccountLine>()
        out.add(AccountLine("الحساب السابق" + if (prevSide.isEmpty()) "" else " $prevSide", fig(d.previousBalance, prevSide)))
        // **«اجمالي الفاتورة» = الفاتورة شاملة الضريبة** (قرار مينا، ٢ يناير ٢٠٢٧: «الاجمالي شامل
        // الضريبة»). قبل كده كان الرقم ده **من غير** الضريبة، والضريبة سطر لوحدها، فما كانش فيه
        // سطر على أي ورقة بيطابق «الإجمالي» اللي على الشاشة — الفرق دايمًا = الضريبة.
        out.add(AccountLine("اجمالي الفاتورة", money(Math.abs(invoiceTotal))))
        // **«الاجمالي» = الحساب السابق + الفاتورة**. الرقم نفسه ما اتغيّرش؛ اللي اتغيّر إن
        // السطر اللي فوقه بقى شايل الضريبة، فالسطرين بقوا يتقروا مع بعض.
        // **اتجاه «الاجمالي» من الإجمالي نفسه** (عيب ٤٨): كان بياخد كلمة الاتجاه من الحساب
        // السابق، فلو الإجمالي قلب الناحية (رصيد سابق «عليكم» ومرتجع أكبر منه) السطر يطلع
        // بكلمة غلط أو بلا كلمة خالص.
        val grandSide = sideWord(grand, purchase)
        // **اتجاه «الاجمالي» من الإجمالي نفسه** (قرار مينا ٢ يناير ٢٠٢٧): الكلمة بتتكتب جنب
        // «الاجمالي» زي «الحساب السابق» و«الحساب الحالي» — رقم مطلق بلا اتجاه لما الناحية تقلب
        // بيقرا غلط، والورق بيتسلّم للعميل. الرقم نفسه مطلق والكلمة هي اللي بتقول الناحية.
        out.add(AccountLine("الاجمالي" + if (grandSide.isEmpty()) "" else " $grandSide", fig(grand, grandSide)))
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
