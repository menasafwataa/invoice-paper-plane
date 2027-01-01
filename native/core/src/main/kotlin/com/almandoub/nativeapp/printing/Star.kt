package com.almandoub.nativeapp.printing

/**
 * **أوامر Star Line Mode** — البايتات بالحرف من مواصفة Star نفسها
 * (STAR Line Mode Command Specifications Rev 1.80).
 *
 * أهم فرق عن ESC/POS: المحاذاة في Star هي `ESC GS a n` (مش `ESC a n` — دي عند Star معناها
 * «غذّي الورق n سطر»)، والقص `ESC d n`، وصفحة الحروف `ESC GS t n`. والراستر ليه أوامر خاصة
 * (`ESC * r ...`) وبياناته سطر سطر بأمر `b n1 n2 data`.
 */
object Star {

    val INIT: ByteArray = byteArrayOf(0x1B, 0x40)

    fun init(): ByteArray = INIT.copyOf()

    /** `ESC GS a n` — المحاذاة (0 شمال · 1 وسط · 2 يمين). */
    fun align(align: EscPos.Align): ByteArray = byteArrayOf(0x1B, 0x1D, 0x61, align.code)

    /** `ESC E n` — تخانة. */
    fun bold(on: Boolean): ByteArray = byteArrayOf(0x1B, 0x45, if (on) 1 else 0)

    /** `ESC i n1 n2` — مضاعف الطول والعرض. */
    fun doubleSize(on: Boolean): ByteArray = byteArrayOf(0x1B, 0x69, if (on) 1 else 0, if (on) 1 else 0)

    /** `ESC a n` — تغذية n سطر (١–١٢٧). */
    fun feed(lines: Int): ByteArray = byteArrayOf(0x1B, 0x61, lines.coerceIn(1, 127).toByte())

    /** `ESC d n` — قص كامل في مكانه (n = 0). */
    fun cut(): ByteArray = byteArrayOf(0x1B, 0x64, 0x00)

    /** `ESC GS t n` — صفحة الحروف. */
    fun codePage(page: Int): ByteArray = byteArrayOf(0x1B, 0x1D, 0x74, (page and 0xFF).toByte())

    // ------------------------------------------------------------ الراستر

    /** `ESC * r R` — تصفير وضع الراستر. */
    val RASTER_INIT: ByteArray = byteArrayOf(0x1B, 0x2A, 0x72, 0x52)

    /** `ESC * r A` — الدخول لوضع الراستر. */
    val RASTER_ENTER: ByteArray = byteArrayOf(0x1B, 0x2A, 0x72, 0x41)

    /** `ESC * r B` — الخروج من وضع الراستر. */
    val RASTER_QUIT: ByteArray = byteArrayOf(0x1B, 0x2A, 0x72, 0x42)

    /**
     * `ESC * r P n NUL` — طول الصفحة. n رقم عشري مكتوب بحروف ASCII؛ ٠ = طباعة متصلة بدون طول.
     */
    fun rasterPageLength(dots: Int): ByteArray =
        byteArrayOf(0x1B, 0x2A, 0x72, 0x50) + ascii(dots.coerceAtLeast(0)) + byteArrayOf(0x00)

    /** `ESC * r Q n NUL` — جودة الطباعة: ٠ أسرع · ١ عادي · ٢ أعلى جودة. */
    fun rasterQuality(quality: Int): ByteArray =
        byteArrayOf(0x1B, 0x2A, 0x72, 0x51) + ascii(quality.coerceIn(0, 2)) + byteArrayOf(0x00)

    /** جودة الراستر حسب سرعة البروفايل؛ «سرعة الطابعة» = مفيش أمر. */
    fun qualityFor(speed: PrintSpeed): ByteArray? = when (speed) {
        PrintSpeed.DEFAULT -> null
        PrintSpeed.SLOW -> rasterQuality(2)
        PrintSpeed.FAST -> rasterQuality(0)
    }

    /**
     * `b n1 n2 d1..dk` — سطر صورة واحد (k = n1 + n2×256 بايت)، وبعده الطابعة بتنزل سطر نقطة
     * تلقائي وترجع لأول السطر.
     */
    fun rasterLine(row: ByteArray): ByteArray {
        require(row.size in 1..65535) { "سطر الصورة أطول من المسموح: ${row.size} بايت" }
        val out = ByteArray(row.size + 3)
        out[0] = 0x62
        out[1] = (row.size and 0xFF).toByte()
        out[2] = ((row.size ushr 8) and 0xFF).toByte()
        System.arraycopy(row, 0, out, 3, row.size)
        return out
    }

    /** `ESC FF NUL` — اطبع الصفحة (وبعدها قص حسب إعداد FF في الطابعة). */
    val RASTER_PRINT: ByteArray = byteArrayOf(0x1B, 0x0C, 0x00)

    private fun ascii(n: Int): ByteArray = n.toString().toByteArray(Charsets.US_ASCII)
}
