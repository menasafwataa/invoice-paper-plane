package com.almandoub.nativeapp.printing

/**
 * **كلام شاشة الطباعة** (عيب ٥٠): «اتطبعت ✓» ممنوعة من غير دليل إن ورق طلع.
 *
 * المسار الخام على منفذ ٩١٠٠ بيرجّع `ok = true` برسالة أمينة، بس الشاشة كانت بتقول «اتطبعت ✓»
 * على `ok` لوحده. ونفس الحكاية على الورق الحراري: الكتابة على بلوتوث/USB/شبكة بتنجح بمجرد ما
 * البايتات توصل، مش لما ورق يطلع. القرار هنا في مكان واحد.
 */
object SheetPrintCopy {

    const val PRINTED = "اتطبعت ✓"

    /** إرسال اتأكد إنه وصل الطابعة، من غير دليل إن ورق طلع. */
    const val SENT = "اتبعتت للطابعة"

    /** نص التوست بعد إرسال ورقة (IPP/RAW)، أو `null` لو الطباعة فشلت. */
    fun toastFor(sent: IppClient.Sent): String? = when {
        !sent.ok -> null
        sent.confirmed -> PRINTED
        else -> sent.message
    }

    /** الإرسال ده محتاج قراءة أطول على الشاشة (رسالة مش تأكيد)؟ */
    fun needsReading(sent: IppClient.Sent): Boolean = sent.ok && !sent.confirmed

    /** نفس القاعدة على الورق الحراري: مفيش مسار حراري بيرجّع تأكيد إن الورقة خرجت. */
    fun thermalToastFor(ok: Boolean, confirmed: Boolean): String? = when {
        !ok -> null
        confirmed -> PRINTED
        else -> SENT
    }
}
