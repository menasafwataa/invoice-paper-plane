package com.almandoub.nativeapp

/**
 * **النسخة أصلية ولا معاد بناؤها؟**
 *
 * البرنامج بيقارن بصمة شهادة التوقيع اللي هو متثبت بيها بالبصمة اللي إحنا بنبني بيها. نسخة
 * معاد بناؤها بـ`isPaid` معدّلة بتتوقّع بمفتاح تاني يبقى بصمة تانية يبقى الميزات المدفوعة بتتقفل
 * والشاشة بتقول السبب.
 *
 * **حدود الحماية (بصراحة):** ده بيوقف إعادة البناء العادية (نسخة معدّلة بمفتاح جديد). اللي
 * عنده المفتاح الخاص أو بيعدّل على مستوى أعمق بيقدر يشيل الفحص نفسه — مفيش فحص على العميل
 * بيمنع ده ١٠٠٪. اللي بيمنع التزوير الحقيقي هو إن الترخيص نفسه موقّع بمفتاح مش موجود في الـAPK.
 *
 * **مفيش بصمة مكتوبة في الكود**: البصمة بتتحدد وقت البناء (`almandoub.certSha256` في
 * gradle.properties / البناء التلقائي). لو مش محددة، الفحص بيتقال «مش مظبوط» ومش بيقفل حاجة —
 * عشان بناء محلي ما يقفلش الميزات على حد.
 */
object Integrity {

    sealed class Result {
        /** النسخة متوقّعة بالمفتاح الصح. */
        object Verified : Result()

        /** مفيش بصمة متوقعة (بناء محلي/تطوير) — الفحص ما بيتنفذش. */
        object NotConfigured : Result()

        /**
         * **مش قادر أقرا توقيع النسخة** (النظام رفض `getPackageInfo`، أو استثناء).
         *
         * «مش عارف أتحقق» ≠ «مزوّرة»: قبل كده الحالة دي كانت بترجّع [Mismatch]، فأي جهاز نظامه
         * بيرفض قراءة التوقيع كان بيقفل الميزات المدفوعة على **نسخة أصلية** برسالة «مش موقّعة».
         * (١ يناير ٢٠٢٧.) واللي بيعيد بناء النسخة ما يقدرش يستفيد من ده: هو بيعدّل الكود نفسه.
         */
        object Unknown : Result()

        /** التوقيع مش هو — نسخة معاد بناؤها. */
        data class Mismatch(val actual: List<String>) : Result()
    }

    /** بصمات SHA-256 (hex صغير أو كبير) المتوقعة. */
    fun parse(expected: String): List<String> =
        expected.split(',', ';', ' ')
            .map { it.trim().replace(":", "").lowercase() }
            .filter { it.length >= 32 }

    /** القرار من بصمات النسخة الحالية. */
    fun check(actual: List<String>, expectedRaw: String): Result {
        val expected = parse(expectedRaw)
        if (expected.isEmpty()) return Result.NotConfigured
        val actualClean = actual.map { it.replace(":", "").lowercase() }.filter { it.isNotBlank() }
        // **مش قادر أتحقق** — مش مزوّرة. الشاشة ما بتقفلش حاجة على صاحب ترخيص سليم.
        if (actualClean.isEmpty()) return Result.Unknown
        return if (actualClean.any { it in expected }) Result.Verified else Result.Mismatch(actualClean)
    }

    /** هل النسخة دي مسموح لها بالميزات المدفوعة؟ (مفيش بصمة متوقعة = مسموح) */
    fun allowsPaid(result: Result): Boolean = result !is Result.Mismatch
}
