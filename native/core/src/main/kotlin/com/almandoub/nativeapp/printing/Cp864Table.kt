package com.almandoub.nativeapp.printing

/**
 * **جدول CP864** (صفحة العربي القياسية في ESC/POS، `ESC t 22`) — مستخرج من جدول IBM864 المرجعي،
 * مش مكتوب بالإيد: كل بايت متطابق مع الحرف اللي بيطبعه.
 *
 * ملاحظة مهمة اتأكدنا منها من الجدول نفسه: الصفحة دي فيها **الحروف العربية في شكلها المنفصل والنهائي
 * بس** — مفيش أشكال أول الكلمة ولا وسطها، وكمان ناقصة حروف شائعة (أ · إ · ئ). يعني العربي فيها
 * بيطلع مقطّع وناقص حروف، فالعربي بيطلع **صورة** (bitmap) افتراضيًا، والصفحة دي للحروف اللاتينية
 * والأرقام بس. التفاصيل في `Cp864`.
 */
internal object Cp864Table {

    /** البايت اللي مش معرّف في الصفحة = ٠. */
    val BYTE_TO_CHAR: CharArray = charArrayOf(
        '\u0000', '\u0001', '\u0002', '\u0003', '\u0004', '\u0005', '\u0006', '\u0007',  // 0x00
        '\u0008', '\u0009', '\u000A', '\u000B', '\u000C', '\u000D', '\u000E', '\u000F',  // 0x08
        '\u0010', '\u0011', '\u0012', '\u0013', '\u0014', '\u0015', '\u0016', '\u0017',  // 0x10
        '\u0018', '\u0019', '\u001A', '\u001B', '\u001C', '\u001D', '\u001E', '\u001F',  // 0x18
        '\u0020', '\u0021', '\u0022', '\u0023', '\u0024', '\u066A', '\u0026', '\u0027',  // 0x20
        '\u0028', '\u0029', '\u002A', '\u002B', '\u002C', '\u002D', '\u002E', '\u002F',  // 0x28
        '\u0030', '\u0031', '\u0032', '\u0033', '\u0034', '\u0035', '\u0036', '\u0037',  // 0x30
        '\u0038', '\u0039', '\u003A', '\u003B', '\u003C', '\u003D', '\u003E', '\u003F',  // 0x38
        '\u0040', '\u0041', '\u0042', '\u0043', '\u0044', '\u0045', '\u0046', '\u0047',  // 0x40
        '\u0048', '\u0049', '\u004A', '\u004B', '\u004C', '\u004D', '\u004E', '\u004F',  // 0x48
        '\u0050', '\u0051', '\u0052', '\u0053', '\u0054', '\u0055', '\u0056', '\u0057',  // 0x50
        '\u0058', '\u0059', '\u005A', '\u005B', '\u005C', '\u005D', '\u005E', '\u005F',  // 0x58
        '\u0060', '\u0061', '\u0062', '\u0063', '\u0064', '\u0065', '\u0066', '\u0067',  // 0x60
        '\u0068', '\u0069', '\u006A', '\u006B', '\u006C', '\u006D', '\u006E', '\u006F',  // 0x68
        '\u0070', '\u0071', '\u0072', '\u0073', '\u0074', '\u0075', '\u0076', '\u0077',  // 0x70
        '\u0078', '\u0079', '\u007A', '\u007B', '\u007C', '\u007D', '\u007E', '\u007F',  // 0x78
        '\u00B0', '\u00B7', '\u2219', '\u221A', '\u2592', '\u2500', '\u2502', '\u253C',  // 0x80
        '\u2524', '\u252C', '\u251C', '\u2534', '\u2510', '\u250C', '\u2514', '\u2518',  // 0x88
        '\u03B2', '\u221E', '\u03C6', '\u00B1', '\u00BD', '\u00BC', '\u2248', '\u00AB',  // 0x90
        '\u00BB', '\uFEF7', '\uFEF8', '\u0000', '\u0000', '\uFEFB', '\uFEFC', '\u0000',  // 0x98
        '\u00A0', '\u00AD', '\uFE82', '\u00A3', '\u00A4', '\uFE84', '\u0000', '\u0000',  // 0xA0
        '\uFE8E', '\uFE8F', '\uFE95', '\uFE99', '\u060C', '\uFE9D', '\uFEA1', '\uFEA5',  // 0xA8
        '\u0660', '\u0661', '\u0662', '\u0663', '\u0664', '\u0665', '\u0666', '\u0667',  // 0xB0
        '\u0668', '\u0669', '\uFED1', '\u061B', '\uFEB1', '\uFEB5', '\uFEB9', '\u061F',  // 0xB8
        '\u00A2', '\uFE80', '\uFE81', '\uFE83', '\uFE85', '\uFECA', '\uFE8B', '\uFE8D',  // 0xC0
        '\uFE91', '\uFE93', '\uFE97', '\uFE9B', '\uFE9F', '\uFEA3', '\uFEA7', '\uFEA9',  // 0xC8
        '\uFEAB', '\uFEAD', '\uFEAF', '\uFEB3', '\uFEB7', '\uFEBB', '\uFEBF', '\uFEC1',  // 0xD0
        '\uFEC5', '\uFECB', '\uFECF', '\u00A6', '\u00AC', '\u00F7', '\u00D7', '\uFEC9',  // 0xD8
        '\u0640', '\uFED3', '\uFED7', '\uFEDB', '\uFEDF', '\uFEE3', '\uFEE7', '\uFEEB',  // 0xE0
        '\uFEED', '\uFEEF', '\uFEF3', '\uFEBD', '\uFECC', '\uFECE', '\uFECD', '\uFEE1',  // 0xE8
        '\uFE7D', '\u0651', '\uFEE5', '\uFEE9', '\uFEEC', '\uFEF0', '\uFEF2', '\uFED0',  // 0xF0
        '\uFED5', '\uFEF5', '\uFEF6', '\uFEDD', '\uFED9', '\uFEF1', '\u25A0', '\u0000' // 0xF8
    )

    /** الحرف العربي في شكله المنفصل، لكل حرف ليه شكل منفصل في الصفحة. */
    val ISOLATED_FORM: Map<Char, Char> = mapOf(
        '\u0628' to '\uFE8F', // ARABIC LETTER BEH ISOLATED FORM
        '\u062A' to '\uFE95', // ARABIC LETTER TEH ISOLATED FORM
        '\u062B' to '\uFE99', // ARABIC LETTER THEH ISOLATED FORM
        '\u062C' to '\uFE9D', // ARABIC LETTER JEEM ISOLATED FORM
        '\u062D' to '\uFEA1', // ARABIC LETTER HAH ISOLATED FORM
        '\u062E' to '\uFEA5', // ARABIC LETTER KHAH ISOLATED FORM
        '\u0641' to '\uFED1', // ARABIC LETTER FEH ISOLATED FORM
        '\u0633' to '\uFEB1', // ARABIC LETTER SEEN ISOLATED FORM
        '\u0634' to '\uFEB5', // ARABIC LETTER SHEEN ISOLATED FORM
        '\u0635' to '\uFEB9', // ARABIC LETTER SAD ISOLATED FORM
        '\u0621' to '\uFE80', // ARABIC LETTER HAMZA ISOLATED FORM
        // **الحروف اللي كانت ناقصة**: أ · آ · ئ · ؤ كانت بترجع null من `byteOf`، فأي ورقة فيها
        // «إجمالي» أو «أحمد» أو «إيصال» كانت بترجع صورة حتى لو «الطابعة بتوصل الحروف» مفعّل.
        '\u0622' to '\uFE81', // ARABIC LETTER ALEF WITH MADDA ABOVE ISOLATED FORM (آ)
        '\u0623' to '\uFE83', // ARABIC LETTER ALEF WITH HAMZA ABOVE ISOLATED FORM (أ)
        '\u0624' to '\uFE85', // ARABIC LETTER WAW WITH HAMZA ABOVE ISOLATED FORM (ؤ)
        '\u0626' to '\uFE8B', // ARABIC LETTER YEH WITH HAMZA ABOVE ISOLATED FORM (ئ)
        '\u0627' to '\uFE8D', // ARABIC LETTER ALEF ISOLATED FORM
        '\u0629' to '\uFE93', // ARABIC LETTER TEH MARBUTA ISOLATED FORM
        '\u062F' to '\uFEA9', // ARABIC LETTER DAL ISOLATED FORM
        '\u0630' to '\uFEAB', // ARABIC LETTER THAL ISOLATED FORM
        '\u0631' to '\uFEAD', // ARABIC LETTER REH ISOLATED FORM
        '\u0632' to '\uFEAF', // ARABIC LETTER ZAIN ISOLATED FORM
        '\u0637' to '\uFEC1', // ARABIC LETTER TAH ISOLATED FORM
        '\u0638' to '\uFEC5', // ARABIC LETTER ZAH ISOLATED FORM
        '\u0639' to '\uFEC9', // ARABIC LETTER AIN ISOLATED FORM
        '\u0648' to '\uFEED', // ARABIC LETTER WAW ISOLATED FORM
        '\u0649' to '\uFEEF', // ARABIC LETTER ALEF MAKSURA ISOLATED FORM
        '\u0636' to '\uFEBD', // ARABIC LETTER DAD ISOLATED FORM
        '\u063A' to '\uFECD', // ARABIC LETTER GHAIN ISOLATED FORM
        '\u0645' to '\uFEE1', // ARABIC LETTER MEEM ISOLATED FORM
        '\u0646' to '\uFEE5', // ARABIC LETTER NOON ISOLATED FORM
        '\u0647' to '\uFEE9', // ARABIC LETTER HEH ISOLATED FORM
        '\u0642' to '\uFED5', // ARABIC LETTER QAF ISOLATED FORM
        '\u0644' to '\uFEDD', // ARABIC LETTER LAM ISOLATED FORM
        '\u0643' to '\uFED9', // ARABIC LETTER KAF ISOLATED FORM
        '\u064A' to '\uFEF1', // ARABIC LETTER YEH ISOLATED FORM
    )
}
