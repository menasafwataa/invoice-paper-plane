package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * **القالب الافتراضي = الورقة الحالية بالحرف**.
 *
 * السطور المتوقعة تحت مأخوذة من مخرج الورقة الحالية على `native-foundation` (117715e) بنفس المستند التجريبي،
 * ومقارنة السطور بعد `<body>` سطر بسطر — يعني نفس الأرقام ونفس الترتيب ونفس الكلام.
 * (الفرق الوحيد المسموح في الافتراضي: علامات `\\"` الغلط اللي كانت بتطلع في HTML القديم.)
 * أي سطر قديم بيتشال أو تتغيّر أرقامه = عيب، مش تحديث تست.
 *
 * **استثناء واحد متعمّد (٢٥ ديسمبر ٢٠٢٦):** «إجمالي الكمية» اتنقل تحت رقم الفاتورة على طول
 * بقرار مينا («كل فاتورة تطلع رقمها وتحته إجمالي الكمية») — السطر هو هو بنفس الاسم، مكانه بس
 * اللي اتغيّر.
 *
 * **استثناء تاني متعمّد (١ يناير ٢٠٢٧):** مينا اختار شكل الورقة الجديد (تصميم ٢ بالشريط الأسود):
 * نفس الكلام ونفس الأرقام بالحرف، بس الشريط بقى أسود وفيه اسم المحل ونوع المستند والتاريخ،
 * والبنود بقى فيها عمود «م»، وبلوك الحساب بقى مستطيل آخره سطر أسود. مفيش سطر اتغيّر اسمه
 * ولا رقم اتغيّر — التست لسه بيمسك الكلام والأرقام سطر بسطر.
 */
class PaperTemplateGoldenTest {

    private fun sample(withParty: Boolean = true): BackupStore.InvoiceDetail = BackupStore.InvoiceDetail(
        id = "inv-0001",
        number = "L-CS-16730",
        type = "credit_sale",
        partyId = if (withParty) "p1" else null,
        partyName = if (withParty) "بيت الراوي" else "",
        createdAt = "2026-12-28T17:28:39+02:00",
        subtotal = 520.0,
        discount = 20.0,
        extraCharges = 0.0,
        total = 500.0,
        paidStored = 200.0,
        paidShown = 200.0,
        remaining = 300.0,
        effectSide = "customer",
        effect = 300.0,
        notes = "ملاحظة على الفاتورة",
        lines = listOf(
            BackupStore.Line(productName = "شاي العروسة", unit = "كرتونة", qty = 2.0, price = 150.0, total = 300.0, productId = "p1"),
            BackupStore.Line(productName = "سكر", unit = "شيكارة", qty = 4.0, price = 55.0, total = 220.0, productId = "p2"),
        ),
        linesTotal = 520.0,
        partyBalance = 300.0,
        partyBalanceNote = null,
        kept = true,
        linesCount = 2,
        linesSum = 520.0,
        previousBalance = 100.0,
        balanceAfter = 300.0,
        balanceBlockJson = null,
        paidParts = listOf(BackupStore.PaidPart("نقدي", 200.0)),
        refInvoiceId = null,
        refundCash = 0.0,
        extraChargesRaw = null,
        overpaid = 0.0,
    )

    private fun statement(): BackupStore.Statement = BackupStore.Statement(
        id = "p1", name = "بيت الراوي", phone = "01111111111", kind = "customer",
        opening = 100.0,
        rows = listOf(
            BackupStore.StatementRow(date = "2026-12-28", label = "فاتورة بيع آجل", number = "L-CS-16730", amount = 500.0, effect = 500.0, running = 600.0, isVoucher = false, invoiceId = "inv-0001"),
            BackupStore.StatementRow(date = "2026-12-28", label = "سند", number = "L-CR-00007", amount = 200.0, effect = -200.0, running = 400.0, isVoucher = true, invoiceId = null),
        ),
        closing = 300.0, invoiceCount = 2, voucherCount = 1,
    )

    /** سطور جسم الورقة: من `<body>` وبعد، من غير سطور فاضية ولا مسافات في الآخر. */
    private fun body(html: String): List<String> {
        val i = html.indexOf("<body>")
        val text = if (i >= 0) html.substring(i) else html
        return text.split("\n").map { it.trimEnd() }.filter { it.isNotBlank() }
    }
    private val A4 = listOf(
        "<body>",
        "<div class=\"band\"><div class=\"right\"><h2>محل مينا</h2>",
        "</div><div class=\"side\"><div>فاتورة <span dir=\"ltr\">L-CS-16730</span> — بيع آجل</div>",
        "<div>التاريخ: ⁦28-12-2026⁩</div>",
        "</div></div>",
        "<div class=\"sub\"><div>ت: <span dir=\"ltr\">01000000000</span></div>",
        "<div class=\"qtytotal\">إجمالي الكمية: 6</div>",
        "<div>الطرف: بيت الراوي</div>",
        "</div>",
        "<table class=\"items\">",
        "  <tr><th class=\"ix\">م</th><th>الصنف</th><th class=\"q\">الكمية</th><th class=\"p\">السعر</th><th class=\"t\">الإجمالي</th></tr>",
        "  <tr><td class=\"ix\">1</td><td class=\"item\">شاي العروسة</td><td class=\"q\">2</td><td class=\"p\">150.00 ج.م</td><td class=\"t\">300.00 ج.م</td></tr><tr><td class=\"ix\">2</td><td class=\"item\">سكر</td><td class=\"q\">4</td><td class=\"p\">55.00 ج.م</td><td class=\"t\">220.00 ج.م</td></tr>",
        "  <tr class=\"sum\"><td></td><td>الأصناف</td><td></td><td></td><td class=\"t\">500.00 ج.م</td></tr>",
        "</table>",
        "<div class=\"bal\"><div class=\"row\"><span>الحساب السابق (عليكم)</span><span>100.00 ج.م</span></div>",
        "<div class=\"row\"><span>اجمالي الفاتورة</span><span>500.00 ج.م</span></div>",
        "<div class=\"row\"><span>الاجمالي</span><span>600.00 ج.م</span></div>",
        "<div class=\"row\"><span>المدفوع</span><span>300.00 ج.م</span></div>",
        "<div class=\"row last\"><span>الحساب الحالي (عليكم)</span><span>300.00 ج.م</span></div>",
        "</div>",
        "</body></html>"
    )

    private val A4_BARE = listOf(
        "<body>",
        "<div class=\"band\"><div class=\"right\"><h2>محل مينا</h2>",
        "</div><div class=\"side\"><div>فاتورة <span dir=\"ltr\">L-CS-16730</span> — بيع آجل</div>",
        "<div>التاريخ: ⁦28-12-2026⁩</div>",
        "</div></div>",
        "<div class=\"sub\"><div>ت: <span dir=\"ltr\">01000000000</span></div>",
        "<div class=\"qtytotal\">إجمالي الكمية: 6</div>",
        "<div>الطرف: </div>",
        "</div>",
        "<table class=\"items\">",
        "  <tr><th class=\"ix\">م</th><th>الصنف</th><th class=\"q\">الكمية</th><th class=\"p\">السعر</th><th class=\"t\">الإجمالي</th></tr>",
        "  <tr><td class=\"ix\">1</td><td class=\"item\">شاي العروسة</td><td class=\"q\">2</td><td class=\"p\">150.00 ج.م</td><td class=\"t\">300.00 ج.م</td></tr><tr><td class=\"ix\">2</td><td class=\"item\">سكر</td><td class=\"q\">4</td><td class=\"p\">55.00 ج.م</td><td class=\"t\">220.00 ج.م</td></tr>",
        "  <tr class=\"sum\"><td></td><td>الأصناف</td><td></td><td></td><td class=\"t\">500.00 ج.م</td></tr>",
        "</table>",
        "<div class=\"bal\"><div class=\"row\"><span>اجمالي الفاتورة</span><span>500.00 ج.م</span></div>",
        "<div class=\"row\"><span>المدفوع</span><span>300.00 ج.م</span></div>",
        "<div class=\"row last\"><span>الباقي</span><span>300.00 ج.م</span></div>",
        "</div>",
        "</body></html>"
    )

    private val THERMAL = listOf(
        "<body>",
        "<h1>محل مينا</h1>",
        "<div class=\"meta\">ت: <span dir=\"ltr\">01000000000</span></div>",
        "<div class=\"doc\">فاتورة L-CS-16730 — بيع آجل</div>",
        "<div class=\"doc\">إجمالي الكمية: 6</div>",
        "<div class=\"doc\">بيت الراوي · ⁦28-12-2026⁩</div>",
        "<hr>",
        "<table><tr><td class=\"n\">شاي العروسة</td><td class=\"q\">2 × 150.00 ج.م</td><td class=\"t\">300.00 ج.م</td></tr><tr><td class=\"n\">سكر</td><td class=\"q\">4 × 55.00 ج.م</td><td class=\"t\">220.00 ج.م</td></tr></table>",
        "<hr>",
        "<table><tr><td class=\"l\">الحساب السابق (عليكم)</td><td class=\"v\">100.00 ج.م</td></tr><tr><td class=\"l\">اجمالي الفاتورة</td><td class=\"v\">500.00 ج.م</td></tr><tr><td class=\"l\">الاجمالي</td><td class=\"v\">600.00 ج.م</td></tr><tr><td class=\"l\">المدفوع</td><td class=\"v\">300.00 ج.م</td></tr><tr class=\"last\"><td class=\"l\">الحساب الحالي (عليكم)</td><td class=\"v\">300.00 ج.م</td></tr></table>",
        "<hr>",
        "<div class=\"foot\">شكرًا لتعاملكم معنا</div>",
        "</body></html>",
    )

    private val STATEMENT = listOf(
        "<body>",
        "<h2>محل مينا</h2>",
        "<div>ت: <span dir=\"ltr\">01000000000</span></div>",
        "<div>كشف حساب: بيت الراوي — عميل</div>",
        "<div>تاريخ الطباعة: PRINTDATE</div>",
        "<table>",
        "  <tr><th>التاريخ</th><th>الحركة</th><th>المبلغ</th><th>الرصيد</th></tr>",
        "  <tr><td>—</td><td>رصيد افتتاحي</td><td></td><td>100.00 ج.م</td></tr><tr><td>2026-12-28</td><td>فاتورة بيع آجل <span dir=\"ltr\">L-CS-16730</span></td><td>500.00 ج.م</td><td>600.00 ج.م</td></tr><tr><td>2026-12-28</td><td>سند <span dir=\"ltr\">L-CR-00007</span></td><td>-200.00 ج.م</td><td>400.00 ج.م</td></tr>",
        "</table>",
        "<div class=\"sum\">",
        "  <div><span>رصيد سابق</span><span>100.00 ج.م</span></div>",
        "  <div><span>إجمالي مدين (الفترة)</span><span>0.00 ج.م</span></div>",
        "  <div><span>إجمالي دائن (الفترة)</span><span>0.00 ج.م</span></div>",
        "  <div><span>الصافي (الفترة)</span><span>0.00 ج.م</span></div>",
        "  <div><span>الرصيد الحالي</span><span>300.00 ج.م</span></div>",
        "</div>",
        "</body></html>",
    )

    @Test
    fun defaultA4IsTheCurrentPaper() {
        assertEquals(A4, body(Paper.printHtml(sample(), Paper.Ctx("محل مينا", "01000000000"))))
    }

    @Test
    fun defaultA4WithoutPartyIsTheCurrentPaper() {
        assertEquals(A4_BARE, body(Paper.printHtml(sample(withParty = false), Paper.Ctx("محل مينا", "01000000000"))))
    }

    @Test
    fun defaultThermalIsTheCurrentPaper() {
        assertEquals(THERMAL, body(Paper.thermalHtml(sample(), Paper.Ctx("محل مينا", "01000000000"))))
    }

    @Test
    fun defaultStatementIsTheCurrentPaper() {
        val html = Paper.statementHtml(statement(), Paper.Ctx("محل مينا", "01000000000"))
            .replace(Regex("<div>تاريخ الطباعة: [^<]*</div>"), "<div>تاريخ الطباعة: PRINTDATE</div>")
        assertEquals(STATEMENT, body(html))
    }

    /** المشاركة نص عادي — بتتقارن بالحرف من غير أي تطبيع. */
    @Test
    fun defaultShareTextIsTheCurrentText() {
        val expected = """
            |محل مينا
            |ت: ⁦01000000000⁩
            |فاتورة ⁦L-CS-16730⁩ — بيع آجل
            |إجمالي الكمية: 6
            |الطرف: بيت الراوي
            |التاريخ: ⁦28-12-2026⁩
            |
            |شاي العروسة · 2 × 150.00 ج.م = 300.00 ج.م
            |سكر · 4 × 55.00 ج.م = 220.00 ج.م
            |
            |الحساب السابق (عليكم): 100.00 ج.م
            |اجمالي الفاتورة: 500.00 ج.م
            |الاجمالي: 600.00 ج.م
            |المدفوع: 300.00 ج.م
            |الحساب الحالي (عليكم): 300.00 ج.م
            |
        """.trimMargin()
        assertEquals(expected, Paper.shareText(sample(), Paper.Ctx("محل مينا", "01000000000")))
    }
}
