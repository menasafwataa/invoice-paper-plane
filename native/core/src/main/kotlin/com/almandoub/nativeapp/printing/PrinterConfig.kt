package com.almandoub.nativeapp.printing

/**
 * **إعدادات الطابعة** — كل حاجة المندوب بيختارها بنفسه في شاشة الطباعة، ومحفوظة على الجهاز.
 *
 * مفيش أي حاجة هنا بتسأل سيرفر: العنوان (ماك البلوتوث أو IP) والورق والنسخ واللوجو كلهم على التليفون.
 *
 * من يناير ٢٠٢٧ الإعدادات دي بقت **بروفايل لكل طابعة**: نفس الحقول بتتحفظ لكل طابعة على حدة
 * ([PrinterProfileCodec] و`PrinterStore`)، فلو المندوب عنده أكتر من طابعة كل واحدة بلغتها وورقها.
 */
enum class Transport(val label: String) {
    BLUETOOTH("بلوتوث"),
    BLE("بلوتوث BLE"),
    NETWORK("شبكة (IP)"),
    USB("USB"),
}

/** عرض الورق. الأرقام بالـdots على ٢٠٣ نقطة/بوصة — اللي الطابعات الحرارية بتستخدمه. */
enum class PaperWidth(val dots: Int, val cols: Int, val label: String) {
    /** ٥٨ مم: ٤٨ مم مطبوع = ٣٨٤ نقطة = ٣٢ حرف. */
    MM58(384, 32, "٥٨ مم"),

    /** ٧٦ مم: ٦٤ مم مطبوع = ٥١٢ نقطة = ٤٢ حرف. */
    MM76(512, 42, "٧٦ مم"),

    /** ٨٠ مم: ٧٢ مم مطبوع = ٥٧٦ نقطة = ٤٨ حرف (XP-P323B). */
    MM80(576, 48, "٨٠ مم"),
}

/**
 * **إزاي العربي يطلع على الورق.**
 *
 * - [BITMAP]: الورقة بتترسم صورة على التليفون وتتبعت للطابعة كصورة. العربي بيطلع موصول وكامل
 *   على أي طابعة، وده الافتراضي.
 * - [CODE_PAGE]: نص على صفحة CP864 (`ESC t 22`). أسرع وأصغر بكتير، بس الصفحة دي فيها الحروف
 *   العربية منفصلة وناقصة حروف (أ · إ · ئ)، فبتنفع للحروف اللاتينية والأرقام بس — أو لو الطابعة
 *   نفسها بتوصل الحروف (اختيار [textArabic]).
 */
enum class ArabicMode(val label: String) {
    BITMAP("صورة (عربي كامل)"),
    CODE_PAGE("كود بيدج ٨٦٤"),
}

data class PrinterConfig(
    val transport: Transport = Transport.BLUETOOTH,
    /** ماك البلوتوث (كلاسيكي أو BLE)، أو `host` / `host:port` للشبكة، أو `vendor:product` للـUSB. */
    val address: String = "",
    /** الاسم اللي المندوب شافه وقت الاختيار — بيتعرض في الشاشة بس. */
    val name: String = "",
    val width: PaperWidth = PaperWidth.MM80,
    val copies: Int = 1,
    val logo: Boolean = true,
    val arabic: ArabicMode = ArabicMode.BITMAP,
    /** الطابعة بتوصل الحروف العربية بنفسها؟ (بيتستخدم في وضع الكود بيدج بس). */
    val textArabic: Boolean = false,
    /** لغة أوامر الطابعة — البروفايل بيبدأ ESC/POS. */
    val language: PrinterLanguage = PrinterLanguage.ESC_POS,
    /** عرض الورق بالنقاط لو مش واحد من المقاسات الجاهزة (٦٩٦ لطابعة براذر ٦٢ مم مثلًا). ٠ = استخدم [width]. */
    val dots: Int = 0,
    val encoding: TextEncoding = TextEncoding.CP864,
    val speed: PrintSpeed = PrintSpeed.DEFAULT,
    val density: PrintDensity = PrintDensity.DEFAULT,
    /** اقلب الصورة ١٨٠° — للطابعات اللي بتطلع الورقة مقلوبة. */
    val upsideDown: Boolean = false,
    /**
     * **فتح درج الكاش مع الفاتورة** (`ESC p 0 25 250`). مقفول افتراضيًا: أكتر الطابعات مش موصولة
     * بدرج، والأمر لازم يكون اختيار المندوب لكل بروفايل على حدة.
     */
    val cashDrawer: Boolean = false,
    /** نوع الطابعة: حرارية للإيصالات، أو ورق A4/A5. */
    val device: DeviceClass = DeviceClass.THERMAL,
    val sheetSize: SheetSize = SheetSize.A4,
    val sheetOrientation: SheetOrientation = SheetOrientation.PORTRAIT,
    /** هامش الورقة بالمليمتر (طابعة الورق بس). */
    val marginMm: Int = 12,
) {
    val copiesSafe: Int get() = copies.coerceIn(1, 5)

    /** عرض الورق الفعلي بالنقاط: المخصص لو موجود، وإلا المقاس الجاهز. */
    val dotsSafe: Int get() = if (dots in 32..1024) dots else width.dots

    /** عدد الحروف في السطر لوضع النص (خط ١٢ نقطة للحرف في ESC/POS). */
    val colsSafe: Int get() = (dotsSafe / 12).coerceIn(16, 96)

    /** عنوان الشبكة: منفذ ٩١٠٠ الافتراضي لو المندوب كتب IP لوحده. */
    val host: String get() = address.substringBefore(':').trim()

    val port: Int
        get() {
            val p = address.substringAfter(':', "").trim().toIntOrNull()
            return if (p != null && p in 1..65535) p else 9100
        }

    /** مفتاح البروفايل: النوع + العنوان، فكل طابعة ليها إعداداتها. */
    val key: String get() = transport.name + "|" + address.trim().uppercase()

    companion object {
        /**
         * **بروفايل طابعة جديدة**: ESC/POS و٥٨ مم.
         *
         * ٥٨ مم هي أكتر مقاس في الطابعات المحمولة الرخيصة، وESC/POS هو الغالب. المندوب بيغيّرها
         * بدوسة، والمحفوظ القديم لمينا (٨٠ مم) ما بيتغيّرش لأنه متسجل في بروفايله.
         */
        fun forNewPrinter(): PrinterConfig = PrinterConfig(width = PaperWidth.MM58)
    }
}
