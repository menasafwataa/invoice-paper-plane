package com.almandoub.nativeapp.printing

/**
 * **رسالة IPP** (RFC 8010/8011) — الجزء النقي: بناء طلب `Print-Job`، وقراءة كود الحالة
 * وخصائص الطابعة من الرد، وترجمة الأكواد بالعربي.
 *
 * في الـcore عشان الاختبارات تتأكد من البايتات والقراءة من غير تليفون ومن غير طابعة.
 */
object IppMessage {

    const val PRINT_JOB = 0x0002

    private const val TAG_OPERATION_ATTRIBUTES = 0x01
    private const val TAG_END_OF_ATTRIBUTES = 0x03
    private const val TAG_CHARSET = 0x47
    private const val TAG_NATURAL_LANGUAGE = 0x48
    private const val TAG_URI = 0x45
    private const val TAG_NAME = 0x42
    private const val TAG_MIME = 0x49

    /** جسم طلب Print-Job: رأس IPP + خصائص العملية + الورقة (PDF) زي ما هي. */
    fun request(printerUri: String, jobName: String, document: ByteArray): ByteArray {
        val out = java.io.ByteArrayOutputStream(document.size + 256)
        // النسخة ٢٫٠ · العملية Print-Job · رقم الطلب ١
        out.write(byteArrayOf(0x02, 0x00, 0x00, PRINT_JOB.toByte(), 0x00, 0x00, 0x00, 0x01))
        out.write(TAG_OPERATION_ATTRIBUTES)
        attribute(out, TAG_CHARSET, "attributes-charset", "utf-8")
        attribute(out, TAG_NATURAL_LANGUAGE, "attributes-natural-language", "ar")
        attribute(out, TAG_URI, "printer-uri", printerUri)
        attribute(out, TAG_NAME, "requesting-user-name", "almandoub")
        attribute(out, TAG_NAME, "job-name", jobName.ifBlank { "almandoub" })
        attribute(out, TAG_MIME, "document-format", "application/pdf")
        out.write(TAG_END_OF_ATTRIBUTES)
        out.write(document)
        return out.toByteArray()
    }

    /** كود الحالة في أول ٤ بايت من الرد (رقمين، كل واحد بايت). ٠ = نجح. */
    fun statusCode(response: ByteArray): Int {
        if (response.size < 4) return -1
        return ((response[2].toInt() and 0xFF) shl 8) or (response[3].toInt() and 0xFF)
    }

    /** بيقرا قيمة خاصية نصية من الرد (زي status-message أو job-state-reasons). */
    fun attribute(response: ByteArray, name: String): String {
        var i = 8
        while (i + 3 <= response.size) {
            val tag = response[i].toInt() and 0xFF
            if (tag == TAG_END_OF_ATTRIBUTES) break
            // علامات المجموعات (operation-attributes · job-attributes …) بايت لوحده
            if (tag < 0x10) {
                i += 1
                continue
            }
            val nameLength = ((response[i + 1].toInt() and 0xFF) shl 8) or (response[i + 2].toInt() and 0xFF)
            if (nameLength == 0) {
                i += 1
                continue
            }
            if (i + 3 + nameLength + 2 > response.size) break
            val attributeName = String(response, i + 3, nameLength, Charsets.US_ASCII)
            val at = i + 3 + nameLength
            val valueLength = ((response[at].toInt() and 0xFF) shl 8) or (response[at + 1].toInt() and 0xFF)
            if (at + 2 + valueLength > response.size) break
            if (attributeName.equals(name, ignoreCase = true)) {
                return String(response, at + 2, valueLength, Charsets.UTF_8)
            }
            i = at + 2 + valueLength
        }
        return ""
    }

    /** كود IPP بالعربي — المندوب مش هيقرا أكواد. */
    fun explain(code: Int): String = when (code) {
        0x0000 -> "تم بنجاح"
        0x0400 -> "الطلب مش مفهوم (bad-request)"
        0x0401 -> "الطابعة رفضت الطلب (forbidden)"
        0x0402 -> "الطابعة محتاجة تسجيل دخول (not-authenticated)"
        0x0403 -> "الطابعة مش بتقدر تنفّذ الطلب (not-possible)"
        0x0404 -> "الطابعة مش ردّت في الوقت (timeout)"
        0x0405 -> "المسار /ipp/print مش موجود على الطابعة"
        0x0407 -> "الورقة كبيرة على الطابعة (request-entity-too-large)"
        0x0409 -> "الطابعة مش بتقبل PDF (document-format-not-supported)"
        0x040A -> "الطابعة مش بتقبل الإعدادات المرسلة"
        0x040B -> "الطابعة مش بتقبل طريقة الاتصال دي"
        0x040D -> "إعدادات متضاربة في الطلب"
        0x0411 -> "الورقة وصلت تالفة (document-format-error)"
        0x0412 -> "الطابعة مش قادرة تقرا الورقة (document-access-error)"
        0x0500 -> "خطأ جوه الطابعة (internal-error)"
        0x0501 -> "الطابعة مش بتدعم العملية دي (operation-not-supported)"
        0x0502 -> "الطابعة مش متاحة دلوقتي (service-unavailable)"
        0x0503 -> "نسخة IPP مش مدعومة على الطابعة"
        0x0504 -> "خطأ في جهاز الطابعة (device-error)"
        0x0505 -> "خطأ مؤقت في الطابعة — جرب تاني"
        0x0506 -> "الطابعة مش بتستقبل شغل دلوقتي (not-accepting-jobs)"
        0x0507 -> "الطابعة مشغولة (busy)"
        else -> "الطابعة رفضت الشغل (IPP " + code + ")"
    }

    private fun attribute(out: java.io.ByteArrayOutputStream, tag: Int, name: String, value: String) {
        val nameBytes = name.toByteArray(Charsets.US_ASCII)
        val valueBytes = value.toByteArray(Charsets.UTF_8)
        out.write(tag)
        out.write((nameBytes.size ushr 8) and 0xFF)
        out.write(nameBytes.size and 0xFF)
        out.write(nameBytes)
        out.write((valueBytes.size ushr 8) and 0xFF)
        out.write(valueBytes.size and 0xFF)
        out.write(valueBytes)
    }
}
