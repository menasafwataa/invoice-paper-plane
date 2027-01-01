package com.almandoub.nativeapp.printing

/**
 * **أوامر ESC/POS** اللي الطابعة الحرارية بتفهمها — البايتات بالحرف، مفيش مكتبة في النص.
 *
 * كل أمر هنا متأكد منه من مواصفة ESC/POS القياسية، والاختبارات بتقارنه بتسلسل بايتات معروف
 * (`EscPosBytesTest`)، فأي غلطة في بايت واحد بتفشل الاختبار قبل ما توصل لطابعة.
 */
object EscPos {

    /** صفحة العربي القياسية في ESC/POS (CP864). */
    const val CODE_PAGE_864 = 22

    /** أقصى ارتفاع صورة في الشريحة الواحدة: الطابعات الرخيصة بتبفر صورة أطول. */
    const val MAX_BAND_ROWS = 255

    /** `ESC @` — تصفير الطابعة قبل كل إيصال. */
    val INIT: ByteArray = byteArrayOf(0x1B, 0x40)

    fun init(): ByteArray = INIT.copyOf()

    /** `ESC a n` — المحاذاة. */
    fun align(align: Align): ByteArray = byteArrayOf(0x1B, 0x61, align.code)

    /** `ESC E n` — تخانة. */
    fun bold(on: Boolean): ByteArray = byteArrayOf(0x1B, 0x45, if (on) 1 else 0)

    /** `GS ! n` — حجم مضاعف (عرض وارتفاع). */
    fun doubleSize(on: Boolean): ByteArray = byteArrayOf(0x1D, 0x21, if (on) 0x11 else 0x00)

    /** `ESC d n` — تغذية n سطر. */
    fun feed(lines: Int): ByteArray = byteArrayOf(0x1B, 0x64, lines.coerceIn(0, 255).toByte())

    /** `GS V A 0` — قص جزئي (بيقطع الورق ويسيب حتة ماسكة). */
    fun cut(): ByteArray = byteArrayOf(0x1D, 0x56, 0x41, 0x00)

    /**
     * `ESC p m t1 t2` — **نبضة فتح درج الكاش**: المنفذ ٠ (م=0)، ٢٥ × ٢ ملي ثانية (25 · 250).
     *
     * الأمر ده بيتبعت بس لما المندوب يفعّل «فتح درج الكاش» في بروفايل الطابعة (افتراضيًا مقفول):
     * طابعة مش موصولة بدرج بتتجاهله، لكن إحنا ما بنبعتوش من غير ما هو يطلبه.
     */
    fun drawerPulse(): ByteArray = byteArrayOf(0x1B, 0x70, 0x00, 0x19, 0xFA.toByte())

    /** `ESC t n` — اختيار صفحة الحروف. */
    fun codePage(page: Int): ByteArray = byteArrayOf(0x1B, 0x74, (page and 0xFF).toByte())

    /**
     * `ESC 7 n1 n2 n3` — إعداد التسخين: n1 أقصى عدد نقط بتولّع مع بعض (وحدة ٨ نقط)، n2 وقت
     * التسخين (وحدة ١٠ ميكروثانية)، n3 الفاصل بينهم. الطابعات اللي مش بتدعمه بتتجاهله.
     */
    fun heating(maxDots: Int, heatTime: Int, interval: Int): ByteArray = byteArrayOf(
        0x1B, 0x37,
        maxDots.coerceIn(0, 255).toByte(),
        heatTime.coerceIn(0, 255).toByte(),
        interval.coerceIn(0, 255).toByte(),
    )

    /** أمر التسخين حسب كثافة البروفايل؛ «كثافة الطابعة» = مفيش أمر. */
    fun heatingFor(density: PrintDensity): ByteArray? = when (density) {
        PrintDensity.DEFAULT -> null
        PrintDensity.LIGHT -> heating(7, 50, 4)
        PrintDensity.DARK -> heating(7, 120, 0)
    }

    /**
     * `GS v 0 m xL xH yL yH` + بيانات الصورة — الصورة بتتبعت شرايح، كل شريحة أمرها الكامل.
     *
     * xL/xH = عدد بايتات السطر، yL/yH = عدد السطور في الشريحة.
     */
    fun raster(image: RasterImage, bandRows: Int = MAX_BAND_ROWS): List<ByteArray> {
        val rows = bandRows.coerceIn(1, MAX_BAND_ROWS)
        val out = ArrayList<ByteArray>()
        var from = 0
        while (from < image.height) {
            val to = minOf(from + rows, image.height)
            val band = image.band(from, to)
            out.add(rasterBand(band))
            from = to
        }
        return out
    }

    private fun rasterBand(band: RasterImage): ByteArray {
        val widthBytes = band.bytesPerRow
        val header = byteArrayOf(
            0x1D, 0x76, 0x30, 0x00,
            (widthBytes and 0xFF).toByte(),
            ((widthBytes ushr 8) and 0xFF).toByte(),
            (band.height and 0xFF).toByte(),
            ((band.height ushr 8) and 0xFF).toByte(),
        )
        val out = ByteArray(header.size + band.bits.size)
        System.arraycopy(header, 0, out, 0, header.size)
        System.arraycopy(band.bits, 0, out, header.size, band.bits.size)
        return out
    }

    enum class Align(val code: Byte) {
        LEFT(0),
        CENTER(1),
        RIGHT(2),
    }
}
