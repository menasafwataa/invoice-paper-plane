package com.almandoub.nativeapp.printing

/**
 * **الراسم**: بيحوّل الورقة لصورة أحادية اللون. على التليفون بيترسم بالخط والاتجاه (كانفس)،
 * وفي الاختبار رسمة بديلة — والبايتات اللي بتطلع للطابعة هي هي في الحالتين.
 */
interface Rasterizer {
    /**
     * صفحات الورقة: الإيصال الطويل (كشف حساب بمئات الحركات) بيتقسم صفحات، عشان صورة واحدة طويلة
     * تاخد ذاكرة كبيرة على تليفون المندوب.
     *
     * [dots] هو عرض الورق الفعلي بالنقاط (مش مقاس جاهز)، عشان بروفايل الطابعة يقدر يحدد عرض مخصص
     * زي ٦٩٦ نقطة لطابعة براذر.
     */
    fun render(doc: ReceiptDoc, dots: Int): List<RasterImage>
}

/**
 * **الشغل اللي بيتبعت للطابعة**: قايمة شرايح بايتات بالترتيب، وكل شريحة بتتبعت لوحدها عشان
 * التقدّم يبان والذاكرة تفضل صغيرة.
 *
 * من يناير ٢٠٢٧ الاختيار بقى على حسب **لغة الطابعة** في البروفايل ([PrinterLanguage]): نفس الورقة
 * بتترسم مرة واحدة، واللي بيتغير بس الأوامر اللي بتلف الصورة.
 */
object PrintPayload {

    enum class Mode { TEXT, RASTER }

    data class Job(
        val mode: Mode,
        val chunks: List<ByteArray>,
        /** سبب اختيار الصورة لو المندوب طلب نص والعربي مش مسموح. */
        val note: String? = null,
        /** اللغة اللي اتبعتت بيها — بتتعرض في شاشة التشخيص. */
        val language: PrinterLanguage = PrinterLanguage.ESC_POS,
    ) {
        val byteCount: Int get() = chunks.sumOf { it.size }
        val empty: Boolean get() = chunks.isEmpty()
    }

    fun build(doc: ReceiptDoc, config: PrinterConfig, rasterizer: Rasterizer?): Job {
        // **حارس المسار**: طابعة الورق بتطبع PDF من ورقة `Paper` نفسها، مش أوامر حرارية.
        if (config.device == DeviceClass.SHEET) {
            throw IllegalStateException("الطابعة دي طابعة ورق (A4/A5) — بتطبع من ورقة البرنامج مباشرة، مش أوامر إيصال حراري.")
        }
        val dots = config.dotsSafe
        return when (config.language) {
            PrinterLanguage.ESC_POS -> escpos(doc, config, rasterizer, dots)
            PrinterLanguage.STAR -> star(doc, config, rasterizer, dots)
            PrinterLanguage.ZPL -> zpl(doc, config, rasterizer, dots)
            PrinterLanguage.CPCL -> cpcl(doc, config, rasterizer, dots)
            PrinterLanguage.BROTHER -> brother(doc, config, rasterizer, dots)
        }
    }

    /**
     * **اللغات اللي فيها أمر سرعة فعلًا**.
     *
     * ESC/POS مالوش أمر سرعة قياسي، وبراذر مابيبعتش حاجة خالص — يعني الاختيار في الشاشة كان
     * بيتحفظ في البروفايل وما بيوصلش للطابعة، مفتاح مالوش أثر. الشاشة بتشيله للغتين دول.
     */
    fun honoursSpeed(language: PrinterLanguage): Boolean = when (language) {
        PrinterLanguage.STAR, PrinterLanguage.ZPL, PrinterLanguage.CPCL -> true
        PrinterLanguage.ESC_POS, PrinterLanguage.BROTHER -> false
    }

    /**
     * **درج الكاش**: أمر `ESC p` موجود في ESC/POS بس. ستار وZPL وCPCL وبراذر مالهمش نفس الأمر،
     * فالمفتاح بيتشال من الشاشة للغات دي بدل ما يتحفظ من غير أثر.
     */
    fun honoursDrawer(language: PrinterLanguage): Boolean = language == PrinterLanguage.ESC_POS

    /** **الكثافة**: ESC/POS (أمر التسخين) وZPL وCPCL بس — ستار وبراذر مابيقراوهاش. */
    fun honoursDensity(language: PrinterLanguage): Boolean = when (language) {
        PrinterLanguage.ESC_POS, PrinterLanguage.ZPL, PrinterLanguage.CPCL -> true
        PrinterLanguage.STAR, PrinterLanguage.BROTHER -> false
    }

    // ---------------------------------------------------------------- ESC/POS

    private fun escpos(doc: ReceiptDoc, config: PrinterConfig, rasterizer: Rasterizer?, dots: Int): Job {
        if (config.arabic == ArabicMode.CODE_PAGE) {
            val text = ReceiptText.render(
                doc,
                config.width,
                config.copiesSafe,
                config.textArabic,
                EscPosCommands,
                config.encoding,
                config.colsSafe,
            )
            if (text.unsupported == null) {
                // درج الكاش في وضع النص: النبضة بعد القص — بعض الطابعات بتقبلها هنا، واللي مايقبلهاش بتتجاهلها.
                val parts = ArrayList<ByteArray>()
                parts.add(text.bytes)
                if (config.cashDrawer) parts.add(EscPos.drawerPulse())
                return Job(Mode.TEXT, parts, null, PrinterLanguage.ESC_POS)
            }
            if (rasterizer == null) throw IllegalStateException(text.unsupported)
            return escposRaster(doc, config, rasterizer, text.unsupported, dots)
        }
        if (rasterizer == null) throw IllegalStateException("مفيش راسم للورقة على الجهاز")
        return escposRaster(doc, config, rasterizer, null, dots)
    }

    private fun escposRaster(
        doc: ReceiptDoc,
        config: PrinterConfig,
        rasterizer: Rasterizer,
        note: String?,
        dots: Int,
    ): Job {
        val pages = pages(doc, config, rasterizer, dots)
        val chunks = ArrayList<ByteArray>()
        chunks.add(EscPos.init())
        EscPos.heatingFor(config.density)?.let { chunks.add(it) }
        val bands = pages.flatMap { EscPos.raster(it) }
        for (copy in 0 until config.copiesSafe) {
            chunks.addAll(bands)
            chunks.add(EscPos.feed(4))
            // **درج الكاش**: النبضة قبل القص على آخر نسخة…
            if (config.cashDrawer && copy == config.copiesSafe - 1) chunks.add(EscPos.drawerPulse())
            chunks.add(EscPos.cut())
        }
        // …وواحدة كمان بعد القص، للطابعات اللي بتقبل أوامر بعد القطع.
        if (config.cashDrawer) chunks.add(EscPos.drawerPulse())
        return Job(Mode.RASTER, chunks, note, PrinterLanguage.ESC_POS)
    }

    // ---------------------------------------------------------------- Star

    private fun star(doc: ReceiptDoc, config: PrinterConfig, rasterizer: Rasterizer?, dots: Int): Job {
        if (config.arabic == ArabicMode.CODE_PAGE) {
            val text = ReceiptText.render(
                doc,
                config.width,
                config.copiesSafe,
                config.textArabic,
                StarTextCommands,
                config.encoding,
                config.colsSafe,
            )
            if (text.unsupported == null) return Job(Mode.TEXT, listOf(text.bytes), null, PrinterLanguage.STAR)
            if (rasterizer == null) throw IllegalStateException(text.unsupported)
            return starRaster(doc, config, rasterizer, text.unsupported, dots)
        }
        if (rasterizer == null) throw IllegalStateException("مفيش راسم للورقة على الجهاز")
        return starRaster(doc, config, rasterizer, null, dots)
    }

    private fun starRaster(
        doc: ReceiptDoc,
        config: PrinterConfig,
        rasterizer: Rasterizer,
        note: String?,
        dots: Int,
    ): Job {
        val pages = pages(doc, config, rasterizer, dots)
        val chunks = ArrayList<ByteArray>()
        chunks.add(Star.init())
        for (copy in 0 until config.copiesSafe) {
            chunks.add(Star.RASTER_INIT)
            chunks.add(Star.RASTER_ENTER)
            chunks.add(Star.rasterPageLength(0))
            Star.qualityFor(config.speed)?.let { chunks.add(it) }
            for (page in pages) {
                for (y in 0 until page.height) chunks.add(Star.rasterLine(page.band(y, y + 1).bits))
            }
            chunks.add(Star.RASTER_PRINT)
        }
        return Job(Mode.RASTER, chunks, note, PrinterLanguage.STAR)
    }

    // ---------------------------------------------------------------- ZPL · CPCL · براذر

    private fun zpl(doc: ReceiptDoc, config: PrinterConfig, rasterizer: Rasterizer?, dots: Int): Job {
        val pages = pages(doc, config, rasterizer, dots)
        val chunks = ArrayList<ByteArray>()
        for (copy in 0 until config.copiesSafe) {
            for (page in pages) chunks.add(Zpl.label(page, dots, config.speed, config.density))
        }
        return Job(Mode.RASTER, chunks, null, PrinterLanguage.ZPL)
    }

    private fun cpcl(doc: ReceiptDoc, config: PrinterConfig, rasterizer: Rasterizer?, dots: Int): Job {
        val pages = pages(doc, config, rasterizer, dots)
        val chunks = ArrayList<ByteArray>()
        for (copy in 0 until config.copiesSafe) {
            for (page in pages) chunks.add(Cpcl.label(page, dots, config.speed, config.density))
        }
        return Job(Mode.RASTER, chunks, null, PrinterLanguage.CPCL)
    }

    private fun brother(doc: ReceiptDoc, config: PrinterConfig, rasterizer: Rasterizer?, dots: Int): Job {
        val pages = pages(doc, config, rasterizer, dots)
        val chunks = ArrayList<ByteArray>()
        for (copy in 0 until config.copiesSafe) {
            for (i in pages.indices) {
                val body = BrotherRaster.page(pages[i], dots, i, i == pages.size - 1)
                chunks.add(if (i == 0) BrotherRaster.prelude() + body else body)
            }
        }
        return Job(Mode.RASTER, chunks, null, PrinterLanguage.BROTHER)
    }

    // ---------------------------------------------------------------- مشترك

    private fun pages(doc: ReceiptDoc, config: PrinterConfig, rasterizer: Rasterizer?, dots: Int): List<RasterImage> {
        val r = rasterizer ?: throw IllegalStateException("مفيش راسم للورقة على الجهاز")
        val rendered = r.render(doc, dots)
        return if (config.upsideDown) rendered.map { it.rotated180() } else rendered
    }
}
