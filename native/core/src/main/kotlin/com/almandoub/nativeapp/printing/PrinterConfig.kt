package com.almandoub.nativeapp.printing

/**
 * **إعدادات الطابعة** — كل حاجة المندوب بيختارها بنفسه في شاشة الطباعة، ومحفوظة على الجهاز.
 *
 * مفيش أي حاجة هنا بتسأل سيرفر: العنوان (ماك البلوتوث أو IP) والورق والنسخ واللوجو كلهم على التليفون.
 */
enum class Transport(val label: String) {
    BLUETOOTH("بلوتوث"),
    NETWORK("شبكة (IP)"),
    USB("USB"),
}

/** عرض الورق. الأرقام بالـdots على ٢٠٣ نقطة/بوصة — اللي الطابعات الحرارية بتستخدمه. */
enum class PaperWidth(val dots: Int, val cols: Int, val label: String) {
    /** ٥٨ مم: ٤٨ مم مطبوع = ٣٨٤ نقطة = ٣٢ حرف. */
    MM58(384, 32, "٥٨ مم"),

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
    /** ماك البلوتوث، أو `host` / `host:port` للشبكة، أو `vendor:product` للـUSB. */
    val address: String = "",
    /** الاسم اللي المندوب شافه وقت الاختيار — بيتعرض في الشاشة بس. */
    val name: String = "",
    val width: PaperWidth = PaperWidth.MM80,
    val copies: Int = 1,
    val logo: Boolean = true,
    val arabic: ArabicMode = ArabicMode.BITMAP,
    /** الطابعة بتوصل الحروف العربية بنفسها؟ (بيتستخدم في وضع الكود بيدج بس). */
    val textArabic: Boolean = false,
) {
    val copiesSafe: Int get() = copies.coerceIn(1, 5)

    /** عنوان الشبكة: منفذ ٩١٠٠ الافتراضي لو المندوب كتب IP لوحده. */
    val host: String get() = address.substringBefore(':').trim()

    val port: Int
        get() {
            val p = address.substringAfter(':', "").trim().toIntOrNull()
            return if (p != null && p in 1..65535) p else 9100
        }
}
