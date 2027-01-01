package com.almandoub.nativeapp.printing

/**
 * **جدول موديلات الطابعات** — ماركة/موديل ← البروتوكول وعرض الورق والكثافة.
 *
 * ليه؟ لأن التعرف بالاسم على كلمات كان بيرجّع ٥٨ مم لأي موديل مش معروف، فطابعة ٨٠ مم كانت
 * بتطلع مقطوعة من الجناب لحد ما المندوب يظبطها بإيده. دلوقتي المندوب يختار الموديل من قايمة
 * مرة واحدة، والبروفايل بياخد التلاتة مع بعض.
 *
 * **«مش عارف»** هو الافتراضي الآمن: ESC/POS على ٥٨ مم — نفس اللي كان بيحصل قبل كده بالظبط،
 * فاللي مش عارف موديله ما بيتغيّرش عليه حاجة.
 *
 * الكثافة في الجدول موجودة وبتتطبق، بس كل الموديلات عليها «كثافة الطابعة» لحد ما يبقى فيه دليل
 * إن موديل بعينه بيطلع فاتح — مش بنخترع إعداد من عندنا.
 */
object PrinterModels {

    data class Model(
        val id: String,
        val brand: String,
        val name: String,
        val language: PrinterLanguage,
        val width: PaperWidth,
        val density: PrintDensity = PrintDensity.DEFAULT,
        /** عرض مخصص بالنقاط (براذر ٦٢ مم = ٦٩٦) — صفر يعني العرض الجاهز. */
        val dots: Int = 0,
        val note: String = "",
    ) {
        /** العرض الفعلي اللي البروفايل هيطبعه. */
        val dotsValue: Int get() = if (dots > 0) dots else width.dots
        val label: String get() = (brand + " " + name).trim()
    }

    /** «مش عارف» — الافتراضي الآمن اللي كان البرنامج بيعمله قبل الجدول. */
    val UNKNOWN = Model(
        id = "unknown",
        brand = "مش عارف",
        name = "",
        language = PrinterLanguage.ESC_POS,
        width = PaperWidth.MM58,
        note = "الأشهر والأأمن: ESC/POS على ٥٨ مم",
    )

    val ALL: List<Model> = listOf(
        // ——— Xprinter ———
        Model("xprinter-xp58", "Xprinter", "XP-58", PrinterLanguage.ESC_POS, PaperWidth.MM58),
        Model("xprinter-xp80", "Xprinter", "XP-80", PrinterLanguage.ESC_POS, PaperWidth.MM80),
        Model("xprinter-xpn160", "Xprinter", "XP-N160", PrinterLanguage.ESC_POS, PaperWidth.MM80),

        // ——— Gprinter ———
        Model("gprinter-gp58", "Gprinter", "GP-58", PrinterLanguage.ESC_POS, PaperWidth.MM58),
        Model("gprinter-gp80", "Gprinter", "GP-80", PrinterLanguage.ESC_POS, PaperWidth.MM80),

        // ——— Goojprt ———
        Model("goojprt-pt210", "Goojprt", "PT-210", PrinterLanguage.ESC_POS, PaperWidth.MM58),
        Model("goojprt-pt280", "Goojprt", "PT-280", PrinterLanguage.ESC_POS, PaperWidth.MM80),

        // ——— RPP ———
        Model("rpp-58", "RPP", "RPP-58", PrinterLanguage.ESC_POS, PaperWidth.MM58),
        Model("rpp-80", "RPP", "RPP-80", PrinterLanguage.ESC_POS, PaperWidth.MM80),

        // ——— Epson TM ———
        Model("epson-tm20", "Epson TM", "T20", PrinterLanguage.ESC_POS, PaperWidth.MM58),
        Model("epson-tm82", "Epson TM", "T82", PrinterLanguage.ESC_POS, PaperWidth.MM80),
        Model("epson-tm88", "Epson TM", "T88", PrinterLanguage.ESC_POS, PaperWidth.MM80),

        // ——— Star ———
        Model("star-tsp100", "Star", "TSP100", PrinterLanguage.STAR, PaperWidth.MM80),
        Model("star-sml200", "Star", "SM-L200", PrinterLanguage.STAR, PaperWidth.MM58),
        Model("star-smt400", "Star", "SM-T400", PrinterLanguage.STAR, PaperWidth.MM80),

        // ——— Zebra ———
        Model("zebra-zq", "Zebra", "ZQ", PrinterLanguage.CPCL, PaperWidth.MM80),
        Model("zebra-zd", "Zebra", "ZD", PrinterLanguage.ZPL, PaperWidth.MM80),

        // ——— Brother ———
        Model("brother-ql", "Brother", "QL", PrinterLanguage.BROTHER, PaperWidth.MM80, dots = 696),
    )

    /** الموديلات مجمّعة بالماركة — الشاشة بتعرضها كده. */
    fun byBrand(): List<Pair<String, List<Model>>> =
        ALL.groupBy { it.brand }.map { it.key to it.value }

    /**
     * **تطبيق الموديل على البروفايل**: البروتوكول والعرض والكثافة مع بعض — عشان ما يبقاش
     * البروتوكول من موديل والعرض من موديل تاني.
     */
    fun apply(config: PrinterConfig, model: Model): PrinterConfig =
        config.copy(
            language = model.language,
            width = model.width,
            density = model.density,
            dots = model.dots,
            device = DeviceClass.THERMAL,
        )

    /** البروفايل الحالي بيطابق الموديل ده؟ (للعلامة ✓ في الشاشة) */
    fun matches(config: PrinterConfig, model: Model): Boolean =
        config.language == model.language && config.width == model.width && config.dots == model.dots

    /**
     * **أقرب موديل من اسم الطابعة** — بيستخدمه البحث و«طباعة تجريبية» عشان البروفايل يبدأ صح
     * بدل ما يبدأ ٥٨ مم. مالوش نتيجة = [UNKNOWN].
     */
    fun guess(name: String): Model {
        val n = name.lowercase()
        if (n.isBlank()) return UNKNOWN
        // بالاسم الكامل الأول (XP-N160 قبل XP-58)، وبعدين بالموديل لوحده.
        for (m in ALL) {
            val tokens = (m.brand + " " + m.name).lowercase()
            if (tokens.isNotBlank() && n.contains(tokens)) return m
        }
        for (m in ALL) {
            val model = m.name.lowercase()
            if (model.isNotBlank() && n.contains(model)) return m
        }
        return UNKNOWN
    }
}
