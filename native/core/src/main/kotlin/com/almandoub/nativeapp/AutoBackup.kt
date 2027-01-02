package com.almandoub.nativeapp

/**
 * **النسخة التلقائية اليومية على الموبايل** (قرار مينا، ٢ يناير ٢٠٢٧).
 *
 * القاعدة اللي الملف ده بيحرسها: **الرقم السري ما يبقاش سبب في ضياع شغل حد.** لو حد نسي رقمه
 * ومش عارف يدخل البرنامج، لسه عنده نسخة على الجهاز نفسه يقدر يرجّعها بعد إعادة التركيب.
 *
 * عشان كده:
 * ١) **مجانية للكل** — مش مربوطة بتفعيل، ومش من ميزات المدفوعة.
 * ٢) **جوه التخزين الخاص بالتطبيق** (`filesDir/auto-backups`) — الكود في `AutoBackupFiles.kt`.
 *    **النسخة دي بتروح مع التطبيق** لو اتشال أو اتعملت له إعادة تركيب أو التليفون ضاع؛ عشان كده
 *    فيه تنبيه أسبوعي يقول «خد نسخة على درايف أو واتساب». (الكومنت القديم كان بيقول
 *    `Documents/AlMandoub` وده مكانش صح — الكود ما بيكتبش هناك ولا مرة.)
 * ٣) **آخر ٧ نسخ** بس — الأقدم بيتشال.
 * ٤) **مرة في اليوم** باليوم القاهري، مش بالساعة.
 *
 * القرار هنا **حساب خالص** (أسماء ومقارنات) عشان يتست من غير أندرويد؛ الكتابة والقراءة في
 * الشاشة/الخدمة اللي بتنادي.
 */
object AutoBackup {

    /** عدد النسخ اللي بتفضل على الجهاز. */
    const val KEEP = 7

    /** اسم المجلد الثابت — بيتعمل جوّه `Documents`. */
    const val FOLDER = "AlMandoub"

    /** امتداد النسخة التلقائية (نفس امتداد نسخة المستخدم، عشان أي أداة تقراها). */
    private const val SUFFIX = ".json.gz"

    /** اسم نسخة اليوم: `almandoub-auto-2027-01-02.json.gz` */
    fun fileName(day: String): String = "almandoub-auto-" + day + SUFFIX

    /** يوم النسخة من اسم الملف، أو `null` لو الاسم مش بتاع نسخة تلقائية. */
    fun dayOf(name: String): String? {
        val prefix = "almandoub-auto-"
        if (!name.startsWith(prefix) || !name.endsWith(SUFFIX)) return null
        val day = name.substring(prefix.length, name.length - SUFFIX.length)
        return if (Regex("""\d{4}-\d{2}-\d{2}""").matches(day)) day else null
    }

    /** لازم نعمل نسخة النهاردة؟ (آخر نسخة مش من نفس اليوم) */
    fun due(lastDay: String?, today: String): Boolean = lastDay != today

    /**
     * **اللي بيتشال**: كل اللي أقدم من آخر [KEEP] نسخة. بيرجّع أسماء الملفات اللي تتشال.
     * الأسماء اللي مش بتاعة النسخة التلقائية بتتساب في حالها (مش بتتحسب ومش بتتشال).
     */
    fun prune(existing: List<String>, keep: Int = KEEP): List<String> {
        val days = existing.mapNotNull { name -> dayOf(name)?.let { it to name } }
            .sortedByDescending { it.first }
        if (days.size <= keep) return emptyList()
        return days.drop(keep).map { it.second }
    }
}
