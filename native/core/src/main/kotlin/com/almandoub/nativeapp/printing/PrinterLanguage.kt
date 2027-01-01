package com.almandoub.nativeapp.printing

/**
 * **لغة أوامر الطابعة** — كل طابعة بتفهم لغة مختلفة، والمندوب بيختارها من بروفايل الطابعة.
 *
 * اللي بيتبعت في كل لغة هو **نفس الورقة**: الورقة بتترسم صورة على التليفون (زي ما العربي محتاج)،
 * والفرق بس في الأوامر اللي بتلف الصورة. يعني مهما اختار لغة، الأرقام والسطور هي هي.
 *
 * المصادر اللي اتبنت عليها البايتات (اتقروا من المواصفات نفسها، مش تخمين):
 * - ESC/POS: مواصفة إبسون (ومكتوب في [EscPos]).
 * - Star: STAR Line Mode Command Specifications Rev 1.80 — قسم Raster Graphic Command Details.
 * - ZPL: مواصفة زبرا (^XA · ^PW · ^GFA · ^XZ).
 * - CPCL: Zebra CPCL Programming Manual — قسم GRAPHICS (أمر EG) وCONTRAST/SPEED.
 * - Brother: Brother QL Raster Command Reference — ESC i a 01 · ESC i z · g · FF/Control-Z.
 */
enum class PrinterLanguage(val label: String, val note: String) {
    ESC_POS("ESC/POS", "الأشهر: إبسون وكل الطابعات الصينية والمحمولة"),
    STAR("Star", "Star Line Mode — طابعات Star"),
    ZPL("ZPL", "زبرا — طابعات الليبل"),
    CPCL("CPCL", "زبرا المحمولة (ZQ وغيرها)"),
    BROTHER("براذر (راستر)", "طابعات براذر QL للليبل");

    /** اللغات دي ما بتطبعش نص — الورقة كلها صورة، فالعربي فيها مضمون. */
    val rasterOnly: Boolean get() = this == ZPL || this == CPCL || this == BROTHER
}

/** **ترميز النص** في وضع النص (مش الصورة). كل لغة ليها رقم صفحة مختلف لنفس الترميز. */
enum class TextEncoding(val label: String, val escPosPage: Int, val starPage: Int) {
    CP864("عربي (CP864)", 22, 14),
    CP437("لاتيني (CP437)", 0, 1),
    CP1252("ويندوز لاتيني (1252)", 16, 32),
}

/** سرعة الطباعة — بتتطبق في اللغات اللي فيها أمر سرعة، وغير كده بتتساب للطابعة. */
enum class PrintSpeed(val label: String) {
    DEFAULT("سرعة الطابعة"),
    SLOW("أبطأ وأوضح"),
    FAST("أسرع"),
}

/** كثافة الطباعة (غمقان الورقة). */
enum class PrintDensity(val label: String) {
    DEFAULT("كثافة الطابعة"),
    LIGHT("أفتح"),
    DARK("أغمق"),
}

/**
 * **نوع الطابعة** المتوقع من اسمها — تخمين بيبدأ بيه البروفايل، والمندوب بيغيّره لو غلط.
 *
 * التخمين من الاسم بس (مفيش نت ومفيش استعلام للطابعة)، عشان كده كل اختيار بيتحفظ في بروفايل
 * الطابعة وبيتعدّل بدوسة.
 */
enum class PrinterKind(val label: String, val language: PrinterLanguage, val dots: Int) {
    GENERIC("حرارية", PrinterLanguage.ESC_POS, 384),
    STAR_58("Star ٥٨ مم", PrinterLanguage.STAR, 384),
    STAR_80("Star ٨٠ مم", PrinterLanguage.STAR, 576),
    ZEBRA_LABEL("زبرا ليبل", PrinterLanguage.ZPL, 576),
    ZEBRA_MOBILE("زبرا محمولة", PrinterLanguage.CPCL, 576),
    BROTHER_LABEL("براذر ليبل", PrinterLanguage.BROTHER, 696),
}

object PrinterGuess {

    /** نوع الطابعة من اسمها، أو [PrinterKind.GENERIC] لو الاسم ما قالش حاجة. */
    fun kindOf(name: String): PrinterKind {
        val n = name.lowercase()
        return when {
            // براذر: QL للليبل. الاسم لازم يقول «براذر» — «PT-210» طابعة Goojprt حرارية ٥٨ مم
            // ESC/POS، مش براذر، وكانت بتاخد أوامر راستر براذر فتطلع ورق فاضي خالص.
            n.contains("brother") || n.startsWith("ql-") || n.contains(" ql-") ->
                PrinterKind.BROTHER_LABEL

            // زبرا: ZQ/ZR محمولة (CPCL)، ZD/ZT/GK ليبل (ZPL)
            n.contains("zq") || n.contains("zr3") || n.contains("zr6") -> PrinterKind.ZEBRA_MOBILE
            n.contains("zebra") || n.startsWith("zd") || n.startsWith("zt") || n.contains("gx4") ->
                PrinterKind.ZEBRA_LABEL

            // Star: SM-L محمولة ٥٨، SM-T/S/SM-S ٨٠، TSP كاشير
            n.contains("star") || n.startsWith("sm-") || n.startsWith("tsp") || n.startsWith("msp") ->
                if (n.contains("sm-l") || n.contains("sm-l200")) PrinterKind.STAR_58 else PrinterKind.STAR_80

            // إبسون المحمولة
            n.contains("epson") || n.contains("tm-p") || n.contains("tm-m") -> PrinterKind.GENERIC

            // أسماء شائعة للطابعات الصينية المحمولة
            n.contains("xp-") || n.contains("xprinter") || n.contains("rpp") || n.contains("mtp") ||
                n.contains("goojprt") || n.contains("pt-2") || n.contains("pos") ||
                n.contains("printer") || n.contains("print") || n.contains("thermal") ||
                n.contains("gp-") || n.contains("sp-") -> PrinterKind.GENERIC

            else -> PrinterKind.GENERIC
        }
    }

    /**
     * **حرارية ولا ورق؟** المنفذ ٦٣١ (IPP) مفتوح = طابعة ورق أكيد. وغير كده من الاسم: أسماء
     * طابعات المكتب (ليزر/إنك جيت) بتدل على ورق، وأسماء الليبل (QL) بتفضل حرارية.
     */
    fun deviceOf(name: String, ippOpen: Boolean = false): DeviceClass {
        if (ippOpen) return DeviceClass.SHEET
        val n = name.lowercase()
        if (n.contains("ql-") || n.contains("zq") || n.contains("thermal") || n.contains("receipt")) {
            return DeviceClass.THERMAL
        }
        val sheetNames = listOf(
            "laserjet", "officejet", "ecotank", "pixma", "deskjet", "imageclass", "workforce",
            "pagewide", "laser", "mfc-", "dcp-", "hl-", "a4", "a5",
            // إبسون إيكو تانك: ET-2710 · ET-4750 ...
            "et-2", "et-4", "et-5", "et-8",
        )
        return if (sheetNames.any { n.contains(it) }) DeviceClass.SHEET else DeviceClass.THERMAL
    }

    /**
     * **العرض لو الاسم قاله صريح** (٥٨ · ٧٦ · ٨٠)، وإلا `null` — يعني «الاسم ما قالش حاجة،
     * سيب عرض المستخدم زي ما هو». الفرق مهم: `kindOf` بترجّع GENERIC = ٣٨٤ لكل طابعة ما عرفهاش،
     * فلو خدنا الرقم ده على إنه حقيقة، XP-P323B (٨٠ مم في الحقيقة) بتتحوّل ٥٨ بمجرد ما المندوب
     * يدوس على نتيجتها في البحث، والورقة تطلع مقطوعة من الجناب.
     */
    fun widthFromName(name: String): Int? {
        val n = name.lowercase()
        return when {
            n.contains("58") || n.contains("٥٨") -> 384
            n.contains("76") || n.contains("٧٦") -> 512
            n.contains("80") || n.contains("٨٠") -> 576
            else -> null
        }
    }

    /** عرض الورق المتوقّع للاسم — للعرض والتلميح بس، مش لتغيير بروفايل المستخدم. */
    fun dotsOf(name: String, kind: PrinterKind = kindOf(name)): Int =
        widthFromName(name) ?: kind.dots
}
