package com.almandoub.nativeapp.printing

/**
 * **صورة أحادية اللون** جاهزة للطابعة: البت المظبوط = نقطة سودا، وأول بت في البايت = أقصى الشمال.
 *
 * الصورة هي اللي بتخلي العربي يطلع صح: التليفون بيرسم الورقة بالخط والاتجاه، والطابعة بتستقبل نقط.
 */
class RasterImage(val width: Int, val height: Int, val bits: ByteArray) {

    val bytesPerRow: Int = (width + 7) / 8

    init {
        require(width > 0) { "عرض الصورة لازم يكون أكبر من صفر" }
        require(height >= 0) { "ارتفاع الصورة مش ممكن يكون سالب" }
        require(bits.size == bytesPerRow * height) {
            "حجم البيانات مش مطابق للعرض والارتفاع: ${bits.size} بدل ${bytesPerRow * height}"
        }
    }

    fun isBlack(x: Int, y: Int): Boolean {
        if (x < 0 || y < 0 || x >= width || y >= height) return false
        val index = y * bytesPerRow + (x ushr 3)
        val mask = 0x80 ushr (x and 7)
        return (bits[index].toInt() and mask) != 0
    }

    /** شريحة من الصورة (من صف لصف) — الطابعات الصغيرة مش بتستقبل صورة طويلة مرة واحدة. */
    fun band(fromRow: Int, toRow: Int): RasterImage {
        val from = fromRow.coerceIn(0, height)
        val to = toRow.coerceIn(from, height)
        val rows = to - from
        val out = ByteArray(bytesPerRow * rows)
        if (rows > 0) System.arraycopy(bits, from * bytesPerRow, out, 0, out.size)
        return RasterImage(width, rows, out)
    }

    /**
     * **نفس الصورة مقلوبة ١٨٠°** — للطابعات اللي بتطبع الورقة مقلوبة (بيبان في «طباعة تجريبية»:
     * المربع بيطلع فوق والمكتوب تحته، أو الكلام مقلوب). القلب بيحصل هنا في الـcore عشان الاختبارات
     * تتأكد منه من غير تليفون، ومش بيلمس أي حاجة في الرسم نفسه.
     */
    fun rotated180(): RasterImage =
        fromPixels(width, height) { x, y -> isBlack(width - 1 - x, height - 1 - y) }

    companion object {
        /** من دالة بتقول هل النقطة دي سودا — بتستخدمها الاختبارات والرسم على التليفون. */
        fun fromPixels(width: Int, height: Int, black: (x: Int, y: Int) -> Boolean): RasterImage {
            val bytesPerRow = (width + 7) / 8
            val bits = ByteArray(bytesPerRow * height)
            for (y in 0 until height) {
                for (x in 0 until width) {
                    if (!black(x, y)) continue
                    val index = y * bytesPerRow + (x ushr 3)
                    bits[index] = (bits[index].toInt() or (0x80 ushr (x and 7))).toByte()
                }
            }
            return RasterImage(width, height, bits)
        }

        fun blank(width: Int, height: Int): RasterImage = RasterImage(width, height, ByteArray((width + 7) / 8 * height))
    }
}
