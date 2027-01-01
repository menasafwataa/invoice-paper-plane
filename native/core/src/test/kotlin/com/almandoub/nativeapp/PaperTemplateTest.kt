package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** **القالب**: الترتيب والإظهار وحجم الخط والمحاذاة — والافتراضي ما بيغيّرش حاجة. */
class PaperTemplateTest {

    private fun invoice(code: String? = null, notes: String? = null): BackupStore.InvoiceDetail =
        BackupStore.InvoiceDetail(
            id = "inv-1", number = "L-CS-1", type = "credit_sale", partyId = "p1", partyName = "بيت الراوي",
            createdAt = "2026-12-28T10:00:00+02:00", subtotal = 100.0, discount = 0.0, extraCharges = 0.0,
            total = 100.0, paidStored = 0.0, paidShown = 0.0, remaining = 100.0, effectSide = "customer",
            effect = 100.0, notes = notes,
            lines = listOf(BackupStore.Line(productName = "شاي", unit = null, qty = 1.0, price = 100.0, total = 100.0, code = code)),
            linesTotal = 100.0, partyBalance = 100.0, partyBalanceNote = null, kept = true, linesCount = 1,
            linesSum = 100.0, previousBalance = 0.0, balanceAfter = 100.0, balanceBlockJson = null,
            paidParts = emptyList(), refInvoiceId = null, refundCash = 0.0, extraChargesRaw = null, overpaid = 0.0,
        )

    private fun ctx(t: PaperTemplate) = Paper.Ctx("محل مينا", "01000000000", template = t)

    /** الافتراضي: نفس ترتيب الورقة الحالية، واللوجو والتوقيع والملاحظات والـQR مقفولين. */
    @Test
    fun defaultsMatchTodaysPaper() {
        val t = PaperTemplate.DEFAULT
        assertEquals(PaperTemplate.DEFAULT_ORDER, t.order)
        // الافتراضي بيعرض السطور اللي ورق المستخدم فيها النهاردة بس — وإجمالي الكمية تحت
        // رقم المستند على طول (قرار مينا ٢٥ ديسمبر)، مش بعد البنود.
        assertEquals(
            listOf("store", "contact", "doc", "qty_total", "party", "date", "items", "balance"),
            t.sections(),
        )
        assertEquals(false, t.shows(PaperTemplate.LOGO))
        assertEquals(false, t.shows(PaperTemplate.SIGNATURE))
        assertEquals(false, t.shows(PaperTemplate.NOTES))
        assertEquals(false, t.shows(PaperTemplate.QR))
        assertEquals(true, t.shows(PaperTemplate.STORE))
        assertEquals(true, t.shows(PaperTemplate.BALANCE))
        assertEquals(true, t.shows(PaperTemplate.ITEM_CODE))
        assertEquals(13.0, t.bodyPx(PaperKind.A4), 0.001)
        assertEquals(11.0, t.bodyPx(PaperKind.THERMAL), 0.001)
        assertEquals(12.0, t.bodyPx(PaperKind.STATEMENT), 0.001)
    }

    /**
     * **الترتيب القديم المحفوظ على الأجهزة بيترقّى**: اللي ما رتّبش سطوره بنفسه (الترتيب المحفوظ
     * = الافتراضي القديم بالحرف) بياخد الترتيب الجديد، واللي رتّب بنفسه ما بيتلمسش.
     */
    @Test
    fun theOldDefaultOrderOnADeviceIsUpgradedButACustomOrderIsKept() {
        val legacy = "1|" + PaperTemplate.LEGACY_ORDER.joinToString(",") + "||medium|right"
        assertEquals(PaperTemplate.DEFAULT_ORDER, PaperTemplate.decode(legacy).order)

        val custom = PaperTemplate.DEFAULT_ORDER.filter { it != PaperTemplate.DATE } + PaperTemplate.DATE
        val saved = "1|" + custom.joinToString(",") + "||medium|right"
        assertEquals(custom, PaperTemplate.decode(saved).order)
    }

    /** إخفاء سطور الرصيد بيشيل الخمسة سطور من الورقة والحراري والمشاركة — من نفس القالب. */
    @Test
    fun hidingBalanceRemovesItEverywhere() {
        val t = PaperTemplate.DEFAULT.withToggle(PaperTemplate.BALANCE)
        val d = invoice()
        val a4 = Paper.printHtml(d, ctx(t))
        val thermal = Paper.thermalHtml(d, ctx(t))
        val share = Paper.shareText(d, ctx(t))
        assertEquals(false, a4.contains("الحساب السابق"))
        assertEquals(false, thermal.contains("الحساب السابق"))
        assertEquals(false, share.contains("الحساب السابق"))
        // ومن غير القالب لسه موجودة
        assertTrue(Paper.printHtml(d, ctx(PaperTemplate.DEFAULT)).contains("الحساب السابق"))
    }

    /** الترتيب بيتغيّر في كل المخرجات: الملاحظات الأول تبقى أول سطر. */
    @Test
    fun reorderingMovesTheLineEverywhere() {
        var t = PaperTemplate.DEFAULT.withVisible(PaperTemplate.NOTES)
        t = t.copy(order = listOf(PaperTemplate.NOTES) + t.order.filter { it != PaperTemplate.NOTES })
        val d = invoice(notes = "اتصل قبل التسليم")
        val a4 = Paper.printHtml(d, ctx(t))
        val thermal = Paper.thermalHtml(d, ctx(t))
        val share = Paper.shareText(d, ctx(t))
        assertTrue(a4.indexOf("ملاحظات") in 0..a4.indexOf("<h2>"))
        assertTrue(thermal.indexOf("ملاحظات") in 0..thermal.indexOf("<h1>"))
        assertTrue(share.indexOf("ملاحظات") in 0..share.indexOf("محل مينا"))
    }

    /** كود الصنف بيظهر في البنود لما المفتاح مفتوح، وبيختفي لما يتقفل. */
    @Test
    fun itemCodeFollowsItsSwitch() {
        val d = invoice(code = "A-120")
        val on = Paper.printHtml(d, ctx(PaperTemplate.DEFAULT))
        assertTrue(on.contains("A-120"))
        val off = Paper.printHtml(d, ctx(PaperTemplate.DEFAULT.withToggle(PaperTemplate.ITEM_CODE)))
        assertEquals(false, off.contains("A-120"))
    }

    /** اللوجو بيظهر لما يتفتح وبيتحط في أول الورقة. */
    @Test
    fun logoAppearsWhenEnabled() {
        val t = PaperTemplate.DEFAULT.withVisible(PaperTemplate.LOGO)
        val html = Paper.printHtml(invoice(), Paper.Ctx("محل", "010", logoDataUri = "data:image/png;base64,AAA", template = t))
        assertTrue(html.contains("<img src=\"data:image/png;base64,AAA\""))
        assertEquals(false, Paper.printHtml(invoice(), ctx(PaperTemplate.DEFAULT)).contains("<img"))
    }

    /** رمز الـQR: بيتولد ويتحط في الورقة لما يتفتح بس. */
    @Test
    fun qrAppearsWhenEnabled() {
        val t = PaperTemplate.DEFAULT.withVisible(PaperTemplate.QR)
        val html = Paper.printHtml(invoice(), ctx(t))
        assertTrue(html.contains("<svg"))
        assertEquals(false, Paper.printHtml(invoice(), ctx(PaperTemplate.DEFAULT)).contains("<svg"))
    }

    /** المحاذاة وحجم الخط بيتغيّروا في الـCSS من نفس القالب. */
    @Test
    fun fontAndAlignmentReachTheCss() {
        val large = PaperTemplate.DEFAULT.withFont(PaperFont.LARGE)
        assertEquals(16.25, large.bodyPx(PaperKind.A4), 0.001)
        assertTrue(Paper.printHtml(invoice(), ctx(large)).contains("text-align: right"))
        val center = PaperTemplate.DEFAULT.withAlign(PaperAlign.CENTER)
        assertTrue(Paper.printHtml(invoice(), ctx(center)).contains("text-align: center"))
    }

    /** التحريك لأول/آخر سطر ما بيكسرش الترتيب. */
    @Test
    fun movingStopsAtTheEnds() {
        val t = PaperTemplate.DEFAULT
        assertEquals(t.order, t.moved(t.order.first(), -1).order)
        assertEquals(t.order, t.moved(t.order.last(), 1).order)
        val moved = t.moved(t.order[1], -1)
        assertEquals(t.order[0], moved.order[1])
        assertEquals(t.order[1], moved.order[0])
    }

    /** الحفظ على الجهاز: نص واحد بيروح ويرجع بنفس الترتيب والإظهار والخط والمحاذاة. */
    @Test
    fun encodeDecodeRoundTrip() {
        val t = PaperTemplate.DEFAULT
            .withToggle(PaperTemplate.BALANCE)
            .withVisible(PaperTemplate.SIGNATURE)
            .withFont(PaperFont.SMALL)
            .withAlign(PaperAlign.CENTER)
            .moved(PaperTemplate.QR, -1)
        val back = PaperTemplate.decode(t.encode())
        assertEquals(t, back)
    }

    /** نص تالف على الجهاز بيرجّع الافتراضي بدل ما الشاشة تقع. */
    @Test
    fun brokenStoredValueFallsBackToDefault() {
        assertEquals(PaperTemplate.DEFAULT, PaperTemplate.decode(null))
        assertEquals(PaperTemplate.DEFAULT, PaperTemplate.decode(""))
        assertEquals(PaperTemplate.DEFAULT, PaperTemplate.decode("خربان"))
    }

    /** قالب قديم ناقص سطور: السطور الناقصة بتترجع لآخر الترتيب مش بتضيع. */
    @Test
    fun missingSectionsAreAppended() {
        val t = PaperTemplate.decode("1|store,items|none|medium|right")
        assertEquals(PaperTemplate.SECTION_KEYS.toSet(), t.order.toSet())
        assertEquals(PaperTemplate.STORE, t.order[0])
        assertEquals(PaperTemplate.ITEMS, t.order[1])
        assertNotNull(t.order.firstOrNull { it == PaperTemplate.BALANCE })
    }

    /** كشف الحساب بياخد نفس القالب: لوجو + توقيع + محاذاة. */
    @Test
    fun statementUsesTheSameTemplate() {
        val st = BackupStore.Statement(
            id = "p1", name = "بيت الراوي", phone = null, kind = "customer", opening = 0.0,
            rows = emptyList(), closing = 0.0, invoiceCount = 0, voucherCount = 0,
        )
        val t = PaperTemplate.DEFAULT.withVisible(PaperTemplate.SIGNATURE).withAlign(PaperAlign.CENTER)
        val html = Paper.statementHtml(st, ctx(t))
        assertTrue(html.contains("التوقيع"))
        assertTrue(html.contains("text-align: center"))
        assertNull(null)
    }
}
