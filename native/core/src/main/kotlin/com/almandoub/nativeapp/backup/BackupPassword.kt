package com.almandoub.nativeapp.backup

/**
 * **كلمة سر النسخة الاحتياطية في وقت التشغيل**.
 *
 * الكلمة نفسها مش بتتحفظ في الكود ولا في الملف: الشاشة بتسأل المستخدم، وبتحفظها مشفّرة بمفتاح
 * الجهاز ([com.almandoub.nativeapp.SecureStore] في التطبيق) عشان ما يسألهاش كل مرة.
 *
 * المكان ده هو الجسر بين الطبقات: `core` (تصدير/استعادة) مالوش علاقة بأندرويد، فبياخد الكلمة
 * من [current]، ولو مش محددة بيسأل [provider] — والتطبيق بيحط الـprovider عند بدء التشغيل.
 * من غير الاتنين، الملفات المشفّرة بتطلب الكلمة صريح ([BackupFile.PasswordRequired]).
 */
object BackupPassword {

    /** الكلمة الحالية للجلسة (بتتحط من الشاشة بعد ما المستخدم يدخلها). */
    @Volatile
    var current: String? = null

    /** مصدر دائم (التطبيق بيحطه): بيقرا الكلمة المحفوظة مشفّرة على الجهاز. */
    @Volatile
    var provider: (() -> String?)? = null

    /** الكلمة المستخدمة دلوقتي، أو `null` لو مفيش. */
    fun resolve(): String? {
        current?.let { if (it.isNotBlank()) return it }
        return try {
            provider?.invoke()?.takeIf { it.isNotBlank() }
        } catch (e: Throwable) {
            null
        }
    }

    fun set(password: String?) {
        current = password?.takeIf { it.isNotBlank() }
    }

    fun clear() {
        current = null
    }

    /** فيه كلمة سر متاحة (من الجلسة أو من المحفوظ)؟ */
    fun available(): Boolean = resolve() != null
}
