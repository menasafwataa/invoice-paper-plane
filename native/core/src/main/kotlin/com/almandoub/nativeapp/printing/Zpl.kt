package com.almandoub.nativeapp.printing

/**
 * **ZPL** — لغة طابعات الليبل من زبرا (ZD · ZT · GK…).
 *
 * الورقة بتتبعت **صورة** واحدة داخل الليبل (`^GFA`)، فالعربي بيطلع زي ما هو مرسوم على التليفون.
 * كل صفحة = ليبل واحد: `^XA … ^XZ`، وطول الليبل قد الصورة بالظبط (`^LL`) عشان ما يطلعش فراغ.
 */
object Zpl {

    /** أقصى طول ليبل (نقاط) — الليبل الأطول من كده بيتقسم صفحات في [PrintPayload]. */
    const val MAX_LABEL_DOTS = 3000

    /**
     * ليبل واحد للصورة [page] بعرض [dots].
     *
     * `^GFA,bb,bb,bpr,hex` — bb = إجمالي البايتات، bpr = بايتات السطر، والبيانات ست عشري.
     */
    fun label(page: RasterImage, dots: Int, speed: PrintSpeed = PrintSpeed.DEFAULT, density: PrintDensity = PrintDensity.DEFAULT): ByteArray {
        val width = dots.coerceIn(32, 1024)
        val bpr = page.bytesPerRow
        val total = page.bits.size
        val sb = StringBuilder(total * 2 + 256)
        sb.append("^XA\n")
        sb.append("^PW").append(width).append('\n')
        sb.append("^LL").append(page.height.coerceAtLeast(1)).append('\n')
        sb.append("^LH0,0\n")
        darkness(density)?.let { sb.append("^MD").append(it).append('\n') }
        speedIps(speed)?.let { sb.append("^PR").append(it).append('\n') }
        sb.append("^FO0,0\n")
        sb.append("^GFA,").append(total).append(',').append(total).append(',').append(bpr).append(',')
        sb.append(hex(page.bits))
        sb.append("\n^FS\n")
        sb.append("^XZ\n")
        return sb.toString().toByteArray(Charsets.US_ASCII)
    }

    /** `^MD` من -30 لـ30؛ ٠ معناه «كثافة الطابعة» فمش بنبعته. */
    fun darkness(density: PrintDensity): Int? = when (density) {
        PrintDensity.DEFAULT -> null
        PrintDensity.LIGHT -> -10
        PrintDensity.DARK -> 12
    }

    /** `^PR` بالبوصة/ثانية (1–14)؛ ٠ = سرعة الطابعة. */
    fun speedIps(speed: PrintSpeed): Int? = when (speed) {
        PrintSpeed.DEFAULT -> null
        PrintSpeed.SLOW -> 3
        PrintSpeed.FAST -> 8
    }

    fun hex(bytes: ByteArray): String {
        val digits = "0123456789ABCDEF"
        val sb = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            val v = b.toInt() and 0xFF
            sb.append(digits[v ushr 4]).append(digits[v and 0x0F])
        }
        return sb.toString()
    }
}
