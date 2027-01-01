package com.almandoub.nativeapp.printing

import com.almandoub.nativeapp.BackupStore
import com.almandoub.nativeapp.Paper
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **ورق A4/A5 كمسار تاني جانب الحراري**:
 * - نفس ورقة `Paper` (الفاتورة · السند · الكشف) بنفس السطور والأرقام، واللي بيتغيّر بس المقاس
 *   والاتجاه والهامش من البروفايل.
 * - اختيار A4 بيروح لمسار مختلف تمامًا عن الحراري، ومستحيل أوامر إيصال حراري تتطبع على طابعة ورق.
 */
class SheetTest {

    private fun detail() = BackupStore.InvoiceDetail(
        id = "inv-1",
        number = "L-CS-0001",
        type = "credit_sale",
        partyId = "p1",
        partyName = "بيت الرحمة",
        createdAt = "2027-01-01T10:15:00+02:00",
        subtotal = 250.0,
        discount = 0.0,
        extraCharges = 0.0,
        total = 250.0,
        paidStored = 0.0,
        paidShown = 0.0,
        remaining = 1250.0,
        effectSide = "customer",
        effect = 250.0,
        notes = null,
        lines = listOf(
            BackupStore.Line(productName = "سكر", unit = "كيس", qty = 2.0, price = 100.0, total = 200.0),
            BackupStore.Line(productName = "شاي", unit = "علبة", qty = 1.0, price = 50.0, total = 50.0),
        ),
        linesTotal = 250.0,
        partyBalance = 1250.0,
        partyBalanceNote = null,
        kept = true,
        linesCount = 2,
        linesSum = 250.0,
        previousBalance = 1000.0,
        balanceAfter = 1250.0,
        balanceBlockJson = null,
        paidParts = emptyList(),
        refInvoiceId = null,
        refundCash = 0.0,
        extraChargesRaw = null,
        overpaid = 0.0,
    )

    private fun sheetConfig(
        size: SheetSize = SheetSize.A4,
        orientation: SheetOrientation = SheetOrientation.PORTRAIT,
        marginMm: Int = 12,
    ) = PrinterConfig(
        transport = Transport.NETWORK,
        address = "192.168.1.20",
        name = "طابعة المكتب",
        device = DeviceClass.SHEET,
        sheetSize = size,
        sheetOrientation = orientation,
        marginMm = marginMm,
    )

    // ---------------------------------------------------------------- المقاس

    @Test
    fun a4_and_a5_are_the_standard_page_sizes() {
        val a4 = Sheet.page(sheetConfig())
        assertEquals(595, a4.widthPt)
        assertEquals(842, a4.heightPt)
        // ١٢ مم = ٣٤ نقطة
        assertEquals(34, a4.marginPt)
        assertEquals(595 - 68, a4.contentWidthPt)

        val a5 = Sheet.page(sheetConfig(size = SheetSize.A5))
        assertEquals(420, a5.widthPt)
        assertEquals(595, a5.heightPt)

        val landscape = Sheet.page(sheetConfig(orientation = SheetOrientation.LANDSCAPE))
        assertEquals(842, landscape.widthPt)
        assertEquals(595, landscape.heightPt)
    }

    @Test
    fun margins_are_limited_to_something_sane() {
        assertEquals(0, Sheet.page(sheetConfig(marginMm = -5)).marginPt)
        // ٤٠ مم أقصى
        assertEquals(Sheet.mmToPt(40), Sheet.page(sheetConfig(marginMm = 99)).marginPt)
    }

    // ---------------------------------------------------------------- الورقة نفسها

    @Test
    fun the_profile_page_wins_over_the_sheet_default() {
        val html = Paper.printHtml(detail(), Paper.Ctx("محل الاختبار", "01000000000"))
        val wrapped = Sheet.wrap(html, sheetConfig(size = SheetSize.A5, orientation = SheetOrientation.LANDSCAPE, marginMm = 8))
        assertTrue(wrapped.contains("@page { size: A5 landscape; margin: 8mm; }"))
        // القاعدة بتيجي بعد أي @page قديم في الورقة، فبتغلب
        val injected = wrapped.indexOf("@page { size: A5 landscape")
        val head = wrapped.indexOf("</head>")
        assertTrue(injected in 0 until head)
        // والمحتوى نفسه ما اتغيّرش حرف
        assertTrue(wrapped.contains("L-CS-0001"))
        assertTrue(wrapped.contains("بيت الرحمة"))
    }

    /** نفس أرقام الخمسة سطور على الورقة الحرارية وعلى ورقة A4 — من `Paper.accountLines` الاتنين. */
    @Test
    fun the_a4_sheet_and_the_thermal_receipt_carry_the_same_numbers() {
        val d = detail()
        val a4 = Paper.printHtml(d, Paper.Ctx("محل الاختبار", "01000000000"))
        val thermal = Receipts.invoice(d, "محل الاختبار", "01000000000")
        val thermalText = thermal.blocks.filterIsInstance<ReceiptDoc.Block.Kv>()
            .joinToString(" | ") { it.label + ": " + it.value }
        for (line in Paper.accountLines(d)) {
            assertTrue("السطر مش على A4: " + line.label, a4.contains(line.label) && a4.contains(line.value))
            assertTrue("السطر مش على الحراري: " + line.label, thermalText.contains(line.label))
            assertTrue("القيمة مش على الحراري: " + line.value, thermalText.contains(line.value))
        }
    }

    /** السند على A4 بيحمل نفس رقم السند والمبلغ اللي على السند الحراري. */
    @Test
    fun the_voucher_sheet_matches_the_thermal_voucher() {
        val v = BackupStore.Voucher(
            id = "v1",
            number = "L-CR-0007",
            partyType = "customer",
            partyId = "p1",
            partyName = "بيت الرحمة",
            amount = 300.0,
            method = "نقدي",
            direction = "in",
            invoiceId = null,
            createdAt = "2027-01-01T09:00:00+02:00",
        )
        val sheet = Paper.voucherHtml(v, "محل الاختبار", "01000000000", "L-CS-0001")
        assertTrue(sheet.contains("L-CR-0007"))
        assertTrue(sheet.contains(Paper.money(300.0)))
        assertTrue(sheet.contains("بيت الرحمة"))
        assertTrue(sheet.contains("سند قبض"))
        assertTrue(sheet.contains("L-CS-0001"))

        val thermal = Receipts.voucher(v, "محل الاختبار")
        val kv = thermal.blocks.filterIsInstance<ReceiptDoc.Block.Kv>()
        assertTrue(kv.any { it.label == "المبلغ" && it.value == Paper.money(300.0) })
        assertTrue(kv.any { it.label == "الطرف" && it.value == "بيت الرحمة" })
    }

    @Test
    fun the_statement_sheet_is_the_same_statement() {
        val st = BackupStore.Statement(
            id = "p1",
            name = "بيت الرحمة",
            phone = null,
            kind = "customer",
            opening = 500.0,
            rows = listOf(
                BackupStore.StatementRow("2027-01-01", "فاتورة", "L-CS-0001", 250.0, 250.0, 750.0, false, "inv-1"),
            ),
            closing = 750.0,
            invoiceCount = 1,
            voucherCount = 0,
        )
        val sheet = Sheet.wrap(Paper.statementHtml(st, Paper.Ctx("محل الاختبار")), sheetConfig())
        assertTrue(sheet.contains("L-CS-0001"))
        assertTrue(sheet.contains(Paper.money(750.0)))
        assertTrue(sheet.contains("@page { size: A4 portrait; margin: 12mm; }"))
    }

    // ---------------------------------------------------------------- المسار

    @Test
    fun choosing_a4_goes_down_a_different_route_than_thermal() {
        val thermal = PrinterConfig(address = "00:11:22:33:44:55")
        assertEquals(PrintRoute.PHONE, Sheet.route(thermal))
        assertEquals(PrintRoute.SHEET, Sheet.route(sheetConfig()))
        // طابعة ورق بلا عنوان = لسه شاشة الموبايل (مفيش مسار بيتغيّر لوحده)
        assertEquals(PrintRoute.PHONE, Sheet.route(sheetConfig().copy(address = "")))
        // والحراري بلا عنوان كذلك
        assertEquals(PrintRoute.PHONE, Sheet.route(thermal.copy(address = "")))
    }

    /** مستحيل ورقة حراري تتبعت لطابعة ورق، ومستحيل العكس. */
    @Test
    fun the_thermal_payload_refuses_a_sheet_printer() {
        var threw = false
        try {
            PrintPayload.build(
                ReceiptDoc(listOf(ReceiptDoc.Block.Line("x"), ReceiptDoc.Block.Cut)),
                sheetConfig(),
                null,
            )
        } catch (e: IllegalStateException) {
            threw = true
            assertTrue(e.message!!.contains("A4"))
        }
        assertTrue("المفروض يرفض", threw)
    }

    @Test
    fun a_sheet_profile_round_trips_with_its_page_settings() {
        val config = sheetConfig(size = SheetSize.A5, orientation = SheetOrientation.LANDSCAPE, marginMm = 6)
        val decoded = PrinterProfileCodec.decode(PrinterProfileCodec.encode(config))
        assertEquals(DeviceClass.SHEET, decoded.device)
        assertEquals(SheetSize.A5, decoded.sheetSize)
        assertEquals(SheetOrientation.LANDSCAPE, decoded.sheetOrientation)
        assertEquals(6, decoded.marginMm)
        assertEquals(config, decoded)
        // والافتراضي حرارية A4 طولي
        val fresh = PrinterConfig.forNewPrinter()
        assertEquals(DeviceClass.THERMAL, fresh.device)
        assertEquals(SheetSize.A4, fresh.sheetSize)
        assertEquals(SheetOrientation.PORTRAIT, fresh.sheetOrientation)
    }

    @Test
    fun a_laser_printer_name_is_guessed_as_sheet() {
        assertEquals(DeviceClass.SHEET, PrinterGuess.deviceOf("HP LaserJet M404"))
        assertEquals(DeviceClass.SHEET, PrinterGuess.deviceOf("EPSON ET-2710 Series"))
        assertEquals(DeviceClass.SHEET, PrinterGuess.deviceOf("Canon PIXMA G3411"))
        assertEquals(DeviceClass.THERMAL, PrinterGuess.deviceOf("XP-P323B"))
        assertEquals(DeviceClass.THERMAL, PrinterGuess.deviceOf("Brother QL-820NWB"))
        // منفذ IPP مفتوح = طابعة ورق أكيد مهما كان الاسم
        assertEquals(DeviceClass.SHEET, PrinterGuess.deviceOf("Unknown", ippOpen = true))
    }
}
