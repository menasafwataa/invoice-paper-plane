package com.almandoub.nativeapp.printing

/**
 * **الراسم**: بيحوّل الورقة لصورة أحادية اللون. على التليفون بيترسم بالخط والاتجاه (كانفس)،
 * وفي الاختبار رسمة بديلة — والبايتات اللي بتطلع للطابعة هي هي في الحالتين.
 */
interface Rasterizer {
    /**
     * صفحات الورقة: الإيصال الطويل (كشف حساب بمئات الحركات) بيتقسم صفحات، عشان صورة واحدة طويلة
     * تاخد ذاكرة كبيرة على تليفون المندوب.
     */
    fun render(doc: ReceiptDoc, width: PaperWidth): List<RasterImage>
}

/**
 * **الشغل اللي بيتبعت للطابعة**: قايمة شرايح بايتات بالترتيب، وكل شريحة بتتبعت لوحدها عشان
 * التقدّم يبان والذاكرة تفضل صغيرة.
 */
object PrintPayload {

    enum class Mode { TEXT, RASTER }

    data class Job(
        val mode: Mode,
        val chunks: List<ByteArray>,
        /** سبب اختيار الصورة لو المندوب طلب نص والعربي مش مسموح. */
        val note: String? = null,
    ) {
        val byteCount: Int get() = chunks.sumOf { it.size }
        val empty: Boolean get() = chunks.isEmpty()
    }

    fun build(doc: ReceiptDoc, config: PrinterConfig, rasterizer: Rasterizer?): Job {
        if (config.arabic == ArabicMode.CODE_PAGE) {
            val text = ReceiptText.render(doc, config.width, config.copiesSafe, config.textArabic)
            if (text.unsupported == null) return Job(Mode.TEXT, listOf(text.bytes))
            if (rasterizer == null) throw IllegalStateException(text.unsupported)
            return raster(doc, config, rasterizer, text.unsupported)
        }
        if (rasterizer == null) throw IllegalStateException("مفيش راسم للورقة على الجهاز")
        return raster(doc, config, rasterizer, null)
    }

    private fun raster(doc: ReceiptDoc, config: PrinterConfig, rasterizer: Rasterizer, note: String?): Job {
        val pages = rasterizer.render(doc, config.width)
        val chunks = ArrayList<ByteArray>()
        chunks.add(EscPos.init())
        val bands = pages.flatMap { EscPos.raster(it) }
        for (copy in 0 until config.copiesSafe) {
            chunks.addAll(bands)
            chunks.add(EscPos.feed(4))
            chunks.add(EscPos.cut())
        }
        return Job(Mode.RASTER, chunks, note)
    }
}
