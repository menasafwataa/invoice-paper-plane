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
    fun html(name: String, price: Double, code: String?, size: Size): String {
        val moduleMm = 0.25
        val pattern = try {
            if (code.isNullOrBlank()) "" else {
                val digitsOnly = code.filter { it.isDigit() }
                if (digitsOnly.length == code.length && digitsOnly.isNotEmpty()) Barcode.digits(code) else Barcode.code128B(code)
            }
        } catch (e: Throwable) {
            ""
        }
        val barsHtml = StringBuilder()
        if (pattern.isNotEmpty()) {
            val bars = Barcode.bars(pattern)
            for (b in bars) {
                val w = moduleMm
                barsHtml.append("<span style=\"display:inline-block;width:").append(fmt(w)).append("mm;")
                    .append("height:100%;background:").append(if (b) "#000" else "transparent").append("\"></span>")
            }
        }
        val nameSize = if (size.heightMm <= 25) 3.0 else 3.4
        val priceSize = if (size.heightMm <= 25) 5.0 else 6.0
        return "<!DOCTYPE html><html dir=\"rtl\"><head><meta charset=\"utf-8\"><style>" +
            "@page{size:${fmt(size.widthMm)}mm ${fmt(size.heightMm)}mm;margin:0}" +
            "html,body{margin:0;padding:0;background:#fff;color:#000;font-family:sans-serif}" +
            ".label{width:${fmt(size.widthMm)}mm;height:${fmt(size.heightMm)}mm;box-sizing:border-box;" +
            "padding:1.2mm;display:flex;flex-direction:column;align-items:center;justify-content:space-between;text-align:center}" +
            ".name{font-size:${fmt(nameSize)}mm;font-weight:700;line-height:1.15;max-height:7mm;overflow:hidden}" +
            ".price{font-size:${fmt(priceSize)}mm;font-weight:700}" +
            ".bars{display:flex;align-items:stretch;height:6mm;width:100%;justify-content:center;overflow:hidden}" +
            ".code{font-size:2.4mm;letter-spacing:0.2mm;direction:ltr}" +
            "</style></head><body><div class=\"label\">" +
            "<div class=\"name\">" + escape(name) + "</div>" +
            "<div class=\"price\">" + fmt(price) + "</div>" +
            (if (barsHtml.isEmpty()) "" else "<div class=\"bars\">" + barsHtml + "</div>") +
            (if (code.isNullOrBlank()) "" else "<div class=\"code\">" + escape(code) + "</div>") +
            "</div></body></html>"
    }

    /** كام نسخة في الصفحة الواحدة لما المستخدم يطبع ورقة كاملة؟ (شبكة بسيطة) */
    fun sheets(count: Int): Int = if (count <= 0) 0 else count

    private fun fmt(v: Double): String = String.format(java.util.Locale.US, "%.2f", v)

    private fun escape(s: String): String = s
        .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
}
