package com.almandoub.nativeapp

/**
 * **فتح واتساب على رسالة جاهزة**: أندرويد ما بيسمحش لتطبيق يبعت واتساب لوحده من غير
 * واتساب بزنس، فالبرنامج بيعمل اللي يقدر عليه بأمانة: ينبّه في الوقت، ويدوس المستخدم
 * فتفتح المحادثة بالنص مكتوب ومحتاج دوسة «إرسال».
 */
object WhatsApp {

    /** كود مصر الافتراضي: أرقام العملاء مكتوبة محليًا (01…) مش دولية. */
    const val DEFAULT_COUNTRY = "20"

    /** رقم صالح للرابط: أرقام بس، وبكود الدولة. */
    fun normalize(phone: String?): String {
        var digits = (phone ?: "").filter { it.isDigit() }
        if (digits.isEmpty()) return ""
        if (digits.startsWith("00")) digits = digits.substring(2)
        if (digits.startsWith("0")) digits = DEFAULT_COUNTRY + digits.substring(1)
        return digits
    }

    /** رابط wa.me بالنص — الترميز هنا عشان أي نص عربي يعدي. */
    fun link(phone: String?, body: String): String? {
        val number = normalize(phone)
        if (number.isEmpty()) return null
        val text = java.net.URLEncoder.encode(body, "UTF-8").replace("+", "%20")
        return "https://wa.me/" + number + "?text=" + text
    }

    /** نص التذكير الافتراضي — اسم الطرف والرصيد، من غير أي وعد أو تهديد. */
    fun reminderText(partyName: String, balance: Double, storeName: String): String {
        val amount = String.format(java.util.Locale.US, "%,.2f", Money.round2(Math.abs(balance)))
        val who = if (storeName.isBlank()) "" else storeName + "\n"
        return "أهلاً " + partyName + "،\n" + who +
            "الحساب عليك " + amount + " جنيه.\nشكراً."
    }
}
