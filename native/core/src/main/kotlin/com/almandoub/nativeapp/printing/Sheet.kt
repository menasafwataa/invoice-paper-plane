package com.almandoub.nativeapp.printing

/**
 * **ورق A4/A5** — نوع تاني في نظام البروفايلات جانب الطابعة الحرارية.
 *
 * الورقة نفسها هي هي اللي البرنامج بيطبعها من الأول (`Paper.printHtml` · `Paper.statementHtml`)،
 * بنفس السطور والأرقام واللوجو — اللي بيتغيّر بس مقاس الورقة والهوامش والاتجاه من البروفايل،
 * والمسار اللي الورقة بتمشي فيه.
 */
enum class DeviceClass(val label: String) {
    THERMAL("طابعة حرارية (إيصالات)"),
    SHEET("طابعة ورق A4/A5"),
}

/** مقاسات الورق بالنقاط (72 نقطة/بوصة — وحدة الطباعة القياسية). */
enum class SheetSize(val label: String, val widthPt: Int, val heightPt: Int) {
    A4("A4", 595, 842),
    A5("A5", 420, 595),
}

enum class SheetOrientation(val label: String) {
    PORTRAIT("طولي"),
    LANDSCAPE("عرضي"),
}

/** صفحة محسوبة: المقاس النهائي بعد الاتجاه والهامش. */
data class SheetPage(val widthPt: Int, val heightPt: Int, val marginPt: Int) {
    val contentWidthPt: Int get() = (widthPt - 2 * marginPt).coerceAtLeast(1)
    val contentHeightPt: Int get() = (heightPt - 2 * marginPt).coerceAtLeast(1)
}

/**
 * **مسار الطباعة**: شاشة طباعة الموبايل (زي دلوقتي، الافتراضي) أو طابعة A4 متسجلة.
 *
 * الوظيفة دي هي الحارس: طالما ما فيش طابعة ورق متسجلة، «طباعة A4» بتروح لشاشة الموبايل — مفيش
 * مسار بيتغيّر لوحده ولا ورقة بتضيع.
 */
enum class PrintRoute { PHONE, SHEET }

object Sheet {

    /** المليمتر بالنقاط. */
    fun mmToPt(mm: Int): Int = Math.round(mm * 72.0 / 25.4).toInt()

    fun page(config: PrinterConfig): SheetPage {
        val landscape = config.sheetOrientation == SheetOrientation.LANDSCAPE
        val w = if (landscape) config.sheetSize.heightPt else config.sheetSize.widthPt
        val h = if (landscape) config.sheetSize.widthPt else config.sheetSize.heightPt
        return SheetPage(w, h, mmToPt(config.marginMm.coerceIn(0, 40)))
    }

    /** `@page { size: A4 landscape; margin: 12mm; }` — بيتحط في آخر الـhead عشان يغلب أي قاعدة قديمة. */
    fun pageCss(config: PrinterConfig): String {
        val orientation = if (config.sheetOrientation == SheetOrientation.LANDSCAPE) "landscape" else "portrait"
        return "@page { size: ${config.sheetSize.label} $orientation; margin: ${config.marginMm.coerceIn(0, 40)}mm; }"
    }

    /**
     * بياخد HTML الورقة زي ما هو ويحط عليه مقاس البروفايل — السطور والأرقام ما بتتغيّرش حرف.
     */
    fun wrap(html: String, config: PrinterConfig): String {
        val style = "<style>" + pageCss(config) + "</style>"
        val head = html.indexOf("</head>", ignoreCase = true)
        return if (head >= 0) html.substring(0, head) + style + html.substring(head) else style + html
    }

    /** المسار اللي «طباعة A4» هتمشي فيه دلوقتي. */
    fun route(config: PrinterConfig): PrintRoute =
        if (config.device == DeviceClass.SHEET && config.address.isNotBlank()) PrintRoute.SHEET else PrintRoute.PHONE
}
