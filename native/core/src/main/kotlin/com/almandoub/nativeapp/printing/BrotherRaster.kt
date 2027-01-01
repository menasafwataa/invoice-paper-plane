package com.almandoub.nativeapp.printing

/**
 * **راستر براذر (QL)** — أوامر Brother QL Raster Command Reference.
 *
 * البروتوكول سطر سطر:
 * - تصفير: ٢٠٠ بايت `00`، بعدين `ESC i a 01` (وضع الراستر)، بعدين `ESC @`.
 * - معلومات الصفحة: `ESC i z n1..n10` — نوع الورق، عرضها، **عدد سطور الصورة**، ورقم الصفحة.
 * - الوضع: `ESC i M` (قص تلقائي) و`ESC i K` (أوضاع إضافية) و`ESC i d` (هامش التغذية).
 * - سطر الصورة: `g 00 n data` — n لازم يساوي **عرض رأس الطباعة بالبايت** (٩٠ بايت لرأس ٧٢٠ نقطة،
 *   ١٦٢ لرأس ١٢٩٦)، والصورة بتتوسّط في الرأس والباقي أصفار.
 * - نهاية الصفحة: `FF` (0x0C) للصفحات اللي قبل الأخيرة، و`Control-Z` (0x1A) لآخر صفحة.
 *
 * ملاحظة مقصودة: مش بنعلن عرض الورق في `ESC i z` (بنقفل الفلاج بتاعه)، عشان الطابعة تستخدم الورق
 * المحمّل فيها بدل ما ترفض الشغل لو المقاس مختلف (براذر بترفض الصفحة لو العرض المعلن غلط).
 */
object BrotherRaster {

    /** رؤوس براذر: ٧٢٠ نقطة (٩٠ بايت) للموديلات الصغيرة، ١٢٩٦ (١٦٢) لـ1050/1060. */
    const val HEAD_BYTES_720 = 90
    const val HEAD_BYTES_1296 = 162

    /** هامش التغذية اللي براذر بتطلبه (٣٥ نقطة ≈ ٣ مم). */
    const val FEED_MARGIN_DOTS = 35

    private val INVALIDATE = ByteArray(200)
    private val RASTER_MODE = byteArrayOf(0x1B, 0x69, 0x61, 0x01)
    private val INIT = byteArrayOf(0x1B, 0x40)

    fun headBytes(dots: Int): Int = if (dots <= 720) HEAD_BYTES_720 else HEAD_BYTES_1296

    /** بداية الشغل: تصفير + وضع الراستر + تهيئة. بتتبعت مرة واحدة قبل أول صفحة. */
    fun prelude(): ByteArray = INVALIDATE + RASTER_MODE + INIT

    /**
     * صفحة واحدة: معلومات الصفحة + سطور الصورة + أمر الطباعة.
     * [last] = true للصفحة الأخيرة (`Control-Z`) وغيرها `FF`.
     */
    fun page(image: RasterImage, dots: Int, pageIndex: Int, last: Boolean): ByteArray {
        val head = headBytes(dots)
        val out = java.io.ByteArrayOutputStream(head * image.height + 64)
        out.write(printInfo(image.height, pageIndex))
        out.write(byteArrayOf(0x1B, 0x69, 0x4D, 0x00)) // ESC i M: بدون قص تلقائي
        out.write(byteArrayOf(0x1B, 0x69, 0x4B, 0x00)) // ESC i K: بدون أوضاع إضافية
        out.write(margin(FEED_MARGIN_DOTS))
        for (y in 0 until image.height) out.write(row(image, y, dots, head))
        out.write(if (last) 0x1A else 0x0C)
        return out.toByteArray()
    }

    /** `ESC i z n1..n10` — n1 = 0x80 (تعافي الطابعة)، من غير إعلان نوع/عرض الورق. */
    fun printInfo(rows: Int, pageIndex: Int): ByteArray {
        val n = rows.coerceAtLeast(1)
        return byteArrayOf(
            0x1B, 0x69, 0x7A,
            0x80.toByte(),
            0x00, // نوع الورق: غير معلن (نستخدم المحمّل)
            0x00, // عرض الورق: غير معلن
            0x00, // طول الورق: غير معلن
            (n and 0xFF).toByte(),
            ((n ushr 8) and 0xFF).toByte(),
            ((n ushr 16) and 0xFF).toByte(),
            ((n ushr 24) and 0xFF).toByte(),
            (pageIndex and 0xFF).toByte(),
            0x00,
        )
    }

    /** `ESC i d n1 n2` — هامش التغذية بالنقاط (little endian). */
    fun margin(dots: Int): ByteArray =
        byteArrayOf(0x1B, 0x69, 0x64, (dots and 0xFF).toByte(), ((dots ushr 8) and 0xFF).toByte())

    /** سطر صورة واحد: `g 00 n data` — الصورة متوسّطة في عرض الرأس. */
    fun row(image: RasterImage, y: Int, dots: Int, head: Int): ByteArray {
        val out = ByteArray(head + 3)
        out[0] = 0x67
        out[1] = 0x00
        out[2] = head.toByte()
        val headPins = head * 8
        val offset = ((headPins - dots) / 2).coerceAtLeast(0)
        for (x in 0 until dots) {
            if (!image.isBlack(x, y)) continue
            val pin = offset + x
            val index = 3 + (pin ushr 3)
            if (index < out.size) out[index] = (out[index].toInt() or (0x80 ushr (pin and 7))).toByte()
        }
        return out
    }
}
