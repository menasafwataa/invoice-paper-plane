package com.almandoub.nativeapp

/**
 * **الليبل**: مقاسات جاهزة، والورقة بتطلع بنفس مسار الطباعة اللي الإيصال بيمشي فيه
 * (WebView + طابعة أندرويد)، فالبلوتوث والواي فاي والـUSB كلهم بيشتغلوا من نفس المكان.
 *
 * اللي على الليبل: **اسم المحل · اسم الصنف · الباركود · الكود · السعر** — بالعرض الحقيقي
 * بالمليمتر، عشان المقاس اللي المستخدم اختاره هو اللي يطلع على الورق مش تقدير.
 *
 * **الرسم كله هنا في `core`، مش في الشاشة**: `Label.sheetHtml` بتاخد الأصناف والمقاس والورق
 * وبترجّع الورقة كاملة. لما الطباعة الحرارية المباشرة (ESC/POS) تدخل، نفس الوصف ده هو اللي
 * هيتحوّل لبايتات — من غير ما نعيد بناء الليبل في مكان تاني.
 */
object Label {

    /** مقاس ليبل جاهز بالمليمتر. */
    data class Size(val id: String, val label: String, val widthMm: Double, val heightMm: Double)

    val sizes = listOf(
        Size("40x30", "٤٠ × ٣٠ مم", 40.0, 30.0),
        Size("50x25", "٥٠ × ٢٥ مم", 50.0, 25.0),
        Size("58x40", "٥٨ × ٤٠ مم", 58.0, 40.0),
        Size("40x25", "٤٠ × ٢٥ مم", 40.0, 25.0),
    )

    fun size(id: String?): Size = sizes.firstOrNull { it.id == id } ?: sizes[0]

    /** عرض رول الإيصال اللي مينا بيطبع عليه فعلًا (٨٠ مم). */
    const val ROLL_WIDTH_MM = 80.0

    /** الليبل الواحد: اسم الصنف وسعره وكوده وعدد النسخ اللي تتطبع منه. */
    data class Item(val name: String, val price: Double, val code: String?, val copies: Int = 1)

    /**
     * **شكل السعر بعد ما نعرف المقاس**: لو الرقم ورمزه ما دخلوش في عرض الليبل، الرقم بيتطبع
     * لوحده بحجمه والرمز ينزل سطر تحته (قاعدة مينا: «٢٩٠٫٠٠» بدل «٢٩٠٫٠٠ ج.م» والرمز تحت).
     */
    data class PriceShape(
        /** الرقم اللي بيتطبع كبير: `290.00` */
        val number: String,
        /** رمز العملة، أو `null` لو داخل مع الرقم في سطر واحد. */
        val symbolOnOwnLine: String?,
        /** حجم خط الرقم بالمليمتر بعد أي تصغير اضطراري. */
        val fontMm: Double,
    )

    /** حافة الليبل من الجنبين بالمليمتر (الحشو الداخلي). */
    private const val PAD_MM = 1.2

    /**
     * **عرض نص تقديري بالمليمتر**: كل حرف له وزن ثابت × حجم الخط. الأرقام والنقطة أعرض حاجة
     * (الخط عريض)، والعربي أقل شوية، والمسافة أنحف. التقدير مقصود إنه يميل للزيادة — لو الرقم
     * طلع داخل في التقدير يبقى داخل على الورق أكيد.
     */
    fun textWidthMm(text: String, fontMm: Double): Double {
        var units = 0.0
        for (ch in text) {
            units += when {
                ch == ' ' || ch == '\u00A0' -> 0.30
                ch == '.' || ch == ',' -> 0.30
                ch == '-' || ch == '+' -> 0.36
                ch in '0'..'9' -> 0.56
                ch.code in 0x0600..0x06FF -> 0.45
                else -> 0.52
            }
        }
        return units * fontMm
    }

    /** عرض الليبل المتاح للنص (المقاس ناقص الحشو). */
    fun availableMm(size: Size): Double = size.widthMm - 2 * PAD_MM

    /**
     * **السعر هو بطل الليبل**: خطه بياخد ٤٠٪ من ارتفاع الليبل (بحد أقصى ١٢ مم وحد أدنى ٥ مم)،
     * عشان يتقرا من بعيد على الرف. وده بالظبط اللي بيخلي «٢٩٠٫٠٠ ج.م» ما يدخلش في ليبل ٤٠ مم:
     * الرقم لوحده بيدخل، والرمز بينزل سطر تحته.
     */
    fun priceFontMm(size: Size): Double = (size.heightMm * 0.40).coerceIn(5.0, 12.0)

    /**
     * **السعر على المقاس ده**: الرقم + الرمز في سطر واحد لو دخلوا، وإلا الرقم لوحده والرمز
     * سطر تحته. ولو الرقم نفسه أعرض من الليبل، الخط بيصغر لحد ما يدخل (بحد أدنى ٣٫٢ مم —
     * أصغر من كده ما يتقراش من بعيد، فبنقبل إنه ياخد أعرض مساحة ويطلع على سطرين).
     */
    fun priceShape(price: Double, size: Size): PriceShape {
        val number = Paper.amount(price)
        val symbol = Currency.symbol
        val available = availableMm(size)
        var font = priceFontMm(size)
        val inline = number + "\u00A0" + symbol
        if (textWidthMm(inline, font) <= available) {
            return PriceShape(number = inline, symbolOnOwnLine = null, fontMm = font)
        }
        while (font > 3.2 && textWidthMm(number, font) > available) font -= 0.2
        return PriceShape(number = number, symbolOnOwnLine = symbol, fontMm = font)
    }

    /**
     * **HTML الليبل**. الباركود بيترسم بارات حقيقية بعرض محسوب من الموديول، ولو الكود مش نص
     * مدعوم بنكتب الكود نفسه بدون بارات بدل ما نطبع باركود غلط.
     */
    fun html(name: String, price: Double, code: String?, size: Size, roll: Boolean = false): String =
        sheetHtml(listOf(Item(name, price, code)), size, roll, "")

    /**
     * **ورقة الليبل كاملة**: صنف أو أكتر، وكل صنف بعدد نسخه — كل نسخة ليبل لوحده على صفحة،
     * فالطباعة بتطلع بعدد النسخ بالظبط على ورق الليبل أو على رول ٨٠ مم.
     */
    fun sheetHtml(items: List<Item>, size: Size, roll: Boolean, store: String): String {
        val pageCss = if (roll) {
            "@page{size:${fmt(ROLL_WIDTH_MM)}mm ${fmt(size.heightMm + 4)}mm;margin:0}"
        } else {
            "@page{size:${fmt(size.widthMm)}mm ${fmt(size.heightMm)}mm;margin:0}"
        }
        val labelCss = if (roll) {
            "width:${fmt(size.widthMm)}mm;height:${fmt(size.heightMm)}mm;margin:2mm auto 0 auto;"
        } else {
            "width:${fmt(size.widthMm)}mm;height:${fmt(size.heightMm)}mm;"
        }
        val body = StringBuilder()
        val all = ArrayList<Item>()
        for (item in items) {
            val n = if (item.copies < 1) 1 else item.copies
            repeat(n) { all.add(item) }
        }
        for ((idx, item) in all.withIndex()) {
            body.append(labelHtml(item, size, store))
            if (idx != all.size - 1) body.append("<div class=\"brk\"></div>")
        }
        return "<!DOCTYPE html><html dir=\"rtl\"><head><meta charset=\"utf-8\"><style>" +
            pageCss +
            "html,body{margin:0;padding:0;background:#fff;color:#000;font-family:sans-serif}" +
            ".brk{page-break-after:always;break-after:page}" +
            ".label{" + labelCss + "box-sizing:border-box;" +
            "padding:${fmt(PAD_MM)}mm;display:flex;flex-direction:column;align-items:center;" +
            "justify-content:space-between;text-align:center;overflow:hidden}" +
            ".store{font-size:2.4mm;line-height:1.1;max-height:3mm;overflow:hidden;width:100%}" +
            ".name{font-size:${fmt(if (size.heightMm <= 25) 3.0 else 3.4)}mm;font-weight:700;line-height:1.15;" +
            "max-height:7mm;overflow:hidden;width:100%}" +
            ".bars{display:flex;align-items:stretch;height:" + fmt(if (size.heightMm <= 25) 5.0 else 6.0) + "mm;" +
            "width:100%;justify-content:center;overflow:hidden}" +
            ".code{font-size:2.2mm;letter-spacing:0.2mm;direction:ltr}" +
            ".price{font-weight:700;line-height:1}" +
            ".cur{font-size:2.4mm;line-height:1}" +
            "</style></head><body>" + body + "</body></html>"
    }

    /** ليبل واحد. */
    private fun labelHtml(item: Item, size: Size, store: String): String {
        val code = item.code
        val pattern = try {
            if (code.isNullOrBlank()) "" else {
                val digitsOnly = code.filter { it.isDigit() }
                if (digitsOnly.length == code.length && digitsOnly.isNotEmpty()) Barcode.digits(code) else Barcode.code128B(code)
            }
        } catch (e: Throwable) {
            ""
        }
        // **عرض الموديول بيتحسب من المقاس**: الباركود بياخد أعرض مساحة ممكنة في الليبل (بحد ٠.٤ مم
        // للموديول) عشان يتقرا من بعيد. لو الكود طويل لدرجة إن الموديول ينزل تحت ٠.١٩ مم
        // (حد القراءة العملي) ما بنطبعش باركود صغير ما بيتقراش — بنطبع الكود نص.
        val patternModules = if (pattern.isEmpty()) 0 else Barcode.modules(pattern)
        val available = size.widthMm - 4.0
        val moduleMm = if (patternModules == 0) 0.0 else minOf(0.4, available / patternModules)
        val canPrintBars = patternModules > 0 && moduleMm >= 0.19
        val barsHtml = StringBuilder()
        if (canPrintBars) {
            val bars = Barcode.bars(pattern)
            for (b in bars) {
                barsHtml.append("<span style=\"display:inline-block;width:").append(fmt(moduleMm)).append("mm;")
                    .append("height:100%;background:").append(if (b) "#000" else "transparent").append("\"></span>")
            }
        }
        val price = priceShape(item.price, size)
        val storeLine = if (store.isBlank()) "" else
            "<div class=\"store\">" + escape(store) + "</div>"
        return "<div class=\"label\">" +
            storeLine +
            "<div class=\"name\">" + escape(item.name) + "</div>" +
            (if (!canPrintBars) "" else "<div class=\"bars\">" + barsHtml + "</div>") +
            (if (code.isNullOrBlank()) "" else "<div class=\"code\">" + escape(code) + "</div>") +
            "<div class=\"price\" style=\"font-size:" + fmt(price.fontMm) + "mm\">" + escape(price.number) + "</div>" +
            (price.symbolOnOwnLine?.let { "<div class=\"cur\">" + escape(it) + "</div>" } ?: "") +
            "</div>"
    }

    /** كام نسخة في الورقة؟ (صنف × نسخه) */
    fun copies(items: List<Item>): Int = items.sumOf { if (it.copies < 1) 1 else it.copies }

    private fun fmt(v: Double): String = String.format(java.util.Locale.US, "%.2f", v)

    private fun escape(s: String): String = s
        .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
}
