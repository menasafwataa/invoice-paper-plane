package com.almandoub.nativeapp.printing

/**
 * **أوامر النص** — الورقة نفسها بتتكتب بأوامر مختلفة حسب لغة الطابعة، فالطبقة دي بتخلي
 * `ReceiptText` يكتب مرة واحدة ([TextCommands]) وتتنفذ بـESC/POS أو Star.
 */
interface TextCommands {

    fun init(): ByteArray

    fun codePage(encoding: TextEncoding): ByteArray

    fun align(align: EscPos.Align): ByteArray

    fun bold(on: Boolean): ByteArray

    /** حجم أكبر لسطر اسم المحل. */
    fun title(on: Boolean): ByteArray

    fun feed(lines: Int): ByteArray

    fun cut(): ByteArray

    /** بايتات النص، أو **null** لو فيه حرف مش موجود في الترميز (فالورقة تطلع صورة). */
    fun encode(text: String, encoding: TextEncoding): ByteArray?
}

/** **ESC/POS** — نفس الأوامر اللي كانت في الكود من الأول، من غير أي تغيير في بايت. */
object EscPosCommands : TextCommands {

    override fun init(): ByteArray = EscPos.init()

    override fun codePage(encoding: TextEncoding): ByteArray = EscPos.codePage(encoding.escPosPage)

    override fun align(align: EscPos.Align): ByteArray = EscPos.align(align)

    override fun bold(on: Boolean): ByteArray = EscPos.bold(on)

    override fun title(on: Boolean): ByteArray = EscPos.bold(on)

    override fun feed(lines: Int): ByteArray = EscPos.feed(lines)

    override fun cut(): ByteArray = EscPos.cut()

    override fun encode(text: String, encoding: TextEncoding): ByteArray? = TextEncoder.encode(text, encoding)
}

/** **Star Line Mode**. */
object StarTextCommands : TextCommands {

    override fun init(): ByteArray = Star.init()

    override fun codePage(encoding: TextEncoding): ByteArray = Star.codePage(encoding.starPage)

    override fun align(align: EscPos.Align): ByteArray = Star.align(align)

    override fun bold(on: Boolean): ByteArray = Star.bold(on)

    override fun title(on: Boolean): ByteArray = Star.doubleSize(on)

    override fun feed(lines: Int): ByteArray = Star.feed(lines)

    override fun cut(): ByteArray = Star.cut()

    override fun encode(text: String, encoding: TextEncoding): ByteArray? = TextEncoder.encode(text, encoding)
}

/** تحويل النص لبايتات حسب الترميز المختار في البروفايل. */
object TextEncoder {

    fun encode(text: String, encoding: TextEncoding): ByteArray? = when (encoding) {
        // صفحة العربي: نفس الجدول اللي الكود بيستخدمه من الأول (CP864).
        TextEncoding.CP864 -> Cp864.encode(text)
        // الصفحات اللاتينية: الحروف اللي تحت ٠x٧F هي هي في CP437 وCP1252؛ أي حرف أعلى بيرجع صورة.
        TextEncoding.CP437, TextEncoding.CP1252 -> asciiOnly(text)
    }

    private fun asciiOnly(text: String): ByteArray? {
        val out = java.io.ByteArrayOutputStream(text.length)
        for (c in text) {
            if (c.code in 0x20..0x7E) out.write(c.code) else return null
        }
        return out.toByteArray()
    }
}
