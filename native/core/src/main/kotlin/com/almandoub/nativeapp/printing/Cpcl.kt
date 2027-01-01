package com.almandoub.nativeapp.printing

/**
 * **CPCL** — لغة طابعات زبرا المحمولة (ZQ · QLn · iMZ).
 *
 * من CPCL Programming Manual (زبرا):
 * - بداية الجلسة: `! {offset} {hres} {vres} {height} {qty}`.
 * - عرض الصفحة: `PAGE-WIDTH {width}`.
 * - الصورة: `EG {byteWidth} {height} {x} {y} {data}` والبيانات ست عشري (حرفين لكل بايت).
 * - السرعة/الغمقان: `SPEED {n}` و`CONTRAST {n}` (0 افتراضي · 1 متوسط · 2 غامق · 3 غامق جدًا).
 * - النهاية: `FORM` بعدين `PRINT`.
 *
 * كل صفحة ليبل واحد، وطوله قد الصورة بالظبط.
 */
object Cpcl {

    fun label(page: RasterImage, dots: Int, speed: PrintSpeed = PrintSpeed.DEFAULT, density: PrintDensity = PrintDensity.DEFAULT): ByteArray {
        val width = dots.coerceIn(32, 1024)
        val height = page.height.coerceAtLeast(1)
        val sb = StringBuilder(page.bits.size * 2 + 256)
        sb.append("! 0 200 200 ").append(height).append(" 1\r\n")
        sb.append("PAGE-WIDTH ").append(width).append("\r\n")
        speedLevel(speed)?.let { sb.append("SPEED ").append(it).append("\r\n") }
        contrast(density)?.let { sb.append("CONTRAST ").append(it).append("\r\n") }
        sb.append("EG ").append(page.bytesPerRow).append(' ').append(height).append(" 0 0 ")
        val hex = Zpl.hex(page.bits)
        // البيانات الطويلة بتتقسم سطور (زي مثال المواصفة) — الطابعة بتكمل قراءة البيانات عادي.
        var i = 0
        while (i < hex.length) {
            val end = minOf(i + 256, hex.length)
            sb.append(hex, i, end)
            if (end < hex.length) sb.append("\r\n")
            i = end
        }
        sb.append("\r\nFORM\r\nPRINT\r\n")
        return sb.toString().toByteArray(Charsets.US_ASCII)
    }

    /** `SPEED` من ٠ لأعلى سرعة؛ ٠ = سرعة الطابعة. */
    fun speedLevel(speed: PrintSpeed): Int? = when (speed) {
        PrintSpeed.DEFAULT -> null
        PrintSpeed.SLOW -> 2
        PrintSpeed.FAST -> 5
    }

    /** `CONTRAST`: ٠ افتراضي · ٢ غامق. الفاتح مش مدعوم في CPCL فمش بنبعت أمر. */
    fun contrast(density: PrintDensity): Int? = when (density) {
        PrintDensity.DEFAULT -> null
        PrintDensity.LIGHT -> null
        PrintDensity.DARK -> 2
    }
}
