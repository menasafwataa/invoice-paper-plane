package com.almandoub.nativeapp

import android.content.Context
import com.almandoub.nativeapp.backup.BackupPassword

/**
 * **كلمة سر النسخة الاحتياطية** — بتتحفظ مشفّرة بمفتاح الجهاز (Android Keystore)، فالمندوب
 * بيدخلها مرة واحدة وبيستخدمها بعد كده من غير ما يكتبها كل مرة.
 *
 * **الكلمة هي اللي بتفتح النسخة على أي تليفون تاني**، فمفيش مفتاح محفوظ جوه الملف نفسه: مفتاح
 * الجهاز بيحمي الكلمة من قراءة الـprefs، لكن اللي بيفك الملف على جهاز جديد هو الكلمة نفسها.
 * وده معناه إن ضياع الكلمة = ضياع النسخة، عشان كده الشاشة لازم تعرضها للمستخدم مرة وتقول له
 * يحفظها.
 */
object BackupPasswordStore {

    private const val KEY = "backup_password_v1"

    /** أقل طول مقبول — دي الحماية الوحيدة على ملف فيه كل أسماء العملاء وأرصدتهم. */
    const val MIN_LENGTH = 8

    fun saved(ctx: Context): String? =
        try { SecureStore.get(ctx, KEY) } catch (e: Throwable) { null }

    fun save(ctx: Context, password: String): Boolean =
        SecureStore.put(ctx, KEY, password.trim())

    fun clear(ctx: Context) {
        SecureStore.remove(ctx, KEY)
        BackupPassword.clear()
    }

    /** سبب رفض الكلمة، أو `null` لو مقبولة. */
    fun problem(password: String): String? {
        val clean = password.trim()
        if (clean.length < MIN_LENGTH) {
            return "كلمة السر $MIN_LENGTH حروف على الأقل — دي اللي بتفتح النسخة على أي تليفون."
        }
        if (clean.all { it.isDigit() }) return "كلمة السر أرقام بس سهلة — زوّد حرفين."
        return null
    }

    /**
     * كلمة سر مقترحة سهلة الكتابة (حروف إنجليزي وأرقام، من غير اللي بيتلخبط: 0/O · 1/l).
     * الشاشة بتعرضها للمستخدم مرة وتطلب منه يحفظها.
     */
    fun suggest(): String {
        val alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
        val random = java.security.SecureRandom()
        val sb = StringBuilder()
        for (i in 0 until 12) {
            if (i > 0 && i % 4 == 0) sb.append('-')
            sb.append(alphabet[random.nextInt(alphabet.length)])
        }
        return sb.toString()
    }

    /** الكلمة المتاحة للجلسة (من المحفوظ) — بتحطها [AlmandoubApp] كمصدر للمحرك. */
    fun ensureProvider(ctx: Context) {
        BackupPassword.provider = { saved(ctx.applicationContext) }
    }
}
