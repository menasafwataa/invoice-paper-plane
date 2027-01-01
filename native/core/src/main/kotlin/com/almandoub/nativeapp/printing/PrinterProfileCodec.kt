package com.almandoub.nativeapp.printing

/**
 * **حفظ بروفايل الطابعة كنص واحد** — عشان يتحفظ في SharedPreferences لكل طابعة على حدة من غير
 * قاعدة بيانات ومن غير أي مكتبة.
 *
 * الشكل: سطر لكل حقل `اسم=قيمة`، والشرطة المائلة بتفصل الحروف الخاصة (سطر جديد · = · \). أي حقل
 * ناقص أو قيمة مش مفهومة بترجع للافتراضي، فبروفايل قديم محفوظ من نسخة أقدم بيفضل يفتح.
 */
object PrinterProfileCodec {

    fun encode(config: PrinterConfig): String {
        val lines = listOf(
            "transport" to config.transport.name,
            "address" to escape(config.address),
            "name" to escape(config.name),
            "width" to config.width.name,
            "copies" to config.copiesSafe.toString(),
            "logo" to config.logo.toString(),
            "arabic" to config.arabic.name,
            "textArabic" to config.textArabic.toString(),
            "language" to config.language.name,
            "dots" to config.dots.toString(),
            "encoding" to config.encoding.name,
            "speed" to config.speed.name,
            "density" to config.density.name,
            "upsideDown" to config.upsideDown.toString(),
            "cashDrawer" to config.cashDrawer.toString(),
            "device" to config.device.name,
            "sheetSize" to config.sheetSize.name,
            "sheetOrientation" to config.sheetOrientation.name,
            "marginMm" to config.marginMm.toString(),
        )
        return lines.joinToString("\n") { it.first + "=" + it.second }
    }

    fun decode(text: String?): PrinterConfig {
        if (text.isNullOrBlank()) return PrinterConfig.forNewPrinter()
        val map = HashMap<String, String>()
        for (line in text.split('\n')) {
            val at = line.indexOf('=')
            if (at <= 0) continue
            map[line.substring(0, at).trim()] = line.substring(at + 1)
        }
        return PrinterConfig(
            transport = enumOr(map["transport"], Transport.BLUETOOTH),
            address = unescape(map["address"] ?: ""),
            name = unescape(map["name"] ?: ""),
            width = enumOr(map["width"], PaperWidth.MM80),
            copies = map["copies"]?.toIntOrNull() ?: 1,
            logo = map["logo"]?.toBooleanStrictOrNull() ?: true,
            arabic = enumOr(map["arabic"], ArabicMode.BITMAP),
            textArabic = map["textArabic"]?.toBooleanStrictOrNull() ?: false,
            language = enumOr(map["language"], PrinterLanguage.ESC_POS),
            dots = map["dots"]?.toIntOrNull() ?: 0,
            encoding = enumOr(map["encoding"], TextEncoding.CP864),
            speed = enumOr(map["speed"], PrintSpeed.DEFAULT),
            density = enumOr(map["density"], PrintDensity.DEFAULT),
            upsideDown = map["upsideDown"]?.toBooleanStrictOrNull() ?: false,
            // بروفايل محفوظ قبل الإضافة دي مالوش المفتاح — يفضل مقفول زي الافتراضي.
            cashDrawer = map["cashDrawer"]?.toBooleanStrictOrNull() ?: false,
            device = enumOr(map["device"], DeviceClass.THERMAL),
            sheetSize = enumOr(map["sheetSize"], SheetSize.A4),
            sheetOrientation = enumOr(map["sheetOrientation"], SheetOrientation.PORTRAIT),
            marginMm = map["marginMm"]?.toIntOrNull() ?: 12,
        )
    }

    private inline fun <reified T : Enum<T>> enumOr(value: String?, fallback: T): T =
        try {
            if (value.isNullOrBlank()) fallback else enumValueOf<T>(value)
        } catch (e: Throwable) {
            fallback
        }

    private fun escape(value: String): String =
        value.replace("\\", "\\\\").replace("\n", "\\n").replace("\r", "")

    private fun unescape(value: String): String {
        val sb = StringBuilder(value.length)
        var i = 0
        while (i < value.length) {
            val c = value[i]
            if (c == '\\' && i + 1 < value.length) {
                when (value[i + 1]) {
                    'n' -> sb.append('\n')
                    '\\' -> sb.append('\\')
                    else -> sb.append(value[i + 1])
                }
                i += 2
            } else {
                sb.append(c)
                i++
            }
        }
        return sb.toString()
    }
}
