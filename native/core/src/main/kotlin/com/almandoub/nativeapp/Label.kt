package com.almandoub.nativeapp

/**
 * **الليبل**: مقاسات جاهزة، والورقة بتطلع بنفس مسار الطباعة اللي الإيصال بيمشي فيه
 * (WebView + طابعة أندرويد)، فالبلوتوث والواي فاي والـUSB كلهم بيشتغلوا من نفس المكان.
 *
 * اللي على الليبل: اسم الصنف، سعره، وباركوده — بالعرض الحقيقي بالمليمتر، عشان المقاس
 * اللي المستخدم اختاره هو اللي يطلع على الورق مش تقدير.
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

    /**
     * HTML الليبل. الباركود بيترسم بارات حقيقية بعرض محسوب من الموديول، ولو الكود مش نص
     * مدعوم بنكتب الكود نفسه بدون بارات بدل ما نطبع باركود غلط.
     */
    /** عرض رول الإيصال اللي مينا بيطبع عليه فعلًا (٨٠ مم). */
    const val ROLL_WIDTH_MM = 80.0

    fun html(name: String, price: Double, code: String?, size: Size, roll: Boolean = false): String {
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
                val w = moduleMm
                barsHtml.append("<span style=\"display:inline-block;width:").append(fmt(w)).append("mm;")
                    .append("height:100%;background:").append(if (b) "#000" else "transparent").append("\"></span>")
            }
        }
        val nameSize = if (size.heightMm <= 25) 3.0 else 3.4
        val priceSize = if (size.heightMm <= 25) 5.0 else 6.0
        // **على رول ٨٠ مم**: الليبل بيتطبع بعرضه الحقيقي في نص الرول، والباركود بيفضل بنفس حجم
        // الموديول — يعني ما يتمطّش على عرض الرول وما يتقصّش. الليبل بيقعد فوق الورقة.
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
        return "<!DOCTYPE html><html dir=\"rtl\"><head><meta charset=\"utf-8\"><style>" +
            pageCss +
            "html,body{margin:0;padding:0;background:#fff;color:#000;font-family:sans-serif}" +
            ".label{" + labelCss + "box-sizing:border-box;" +
            "padding:1.2mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between;text-align:center}" +
            ".name{font-size:${fmt(nameSize)}mm;font-weight:700;line-height:1.15;max-height:7mm;overflow:hidden}" +
            ".price{font-size:${fmt(priceSize)}mm;font-weight:700}" +
            ".bars{display:flex;align-items:stretch;height:" + fmt(if (size.heightMm <= 25) 5.0 else 6.0) + "mm;width:100%;justify-content:center;overflow:hidden}" +
            ".code{font-size:2.4mm;letter-spacing:0.2mm;direction:ltr}" +
            "</style></head><body><div class=\"label\">" +
            "<div class=\"name\">" + escape(name) + "</div>" +
            "<div class=\"price\">" + Paper.money(price) + "</div>" +
            (if (!canPrintBars) "" else "<div class=\"bars\">" + barsHtml + "</div>") +
            (if (code.isNullOrBlank()) "" else "<div class=\"code\">" + escape(code) + "</div>") +
            "</div></body></html>"
    }

    /** كام نسخة في الصفحة الواحدة لما المستخدم يطبع ورقة كاملة؟ (شبكة بسيطة) */
    fun sheets(count: Int): Int = if (count <= 0) 0 else count

    private fun fmt(v: Double): String = String.format(java.util.Locale.US, "%.2f", v)

    private fun escape(s: String): String = s
        .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
}
