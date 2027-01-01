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

    /**
     * **الـKeystore بتاع كلمة السر بره الـmain thread** (١ يناير ٢٠٢٧، نفس نمط `EncryptedDb`
     * و`LicenseStore`).
     *
     * شاشة النسخة الاحتياطية بتقرا الكلمة أول ما تفتح، والاستعادة كمان. قراءة الـKeystore على
     * الخيط الرئيسي بتعلّق التليفونات الضعيفة للحظة قبل ما الشاشة ترسم.
     *
     * الخيط ده بيستقبل كمان نداءات المحرّك من خيوط خلفية (`BackupPassword.provider`): لو الطلب
     * مش من الخيط الرئيسي بينفّذ على طول من غير تحويل، فمفيش انتظار متبادل.
     */
    private val keyThread: java.util.concurrent.ExecutorService =
        java.util.concurrent.Executors.newSingleThreadExecutor { r ->
            Thread(r, KEY_THREAD_NAME).apply { isDaemon = true }
        }

    private const val KEY_THREAD_NAME = "almandoub-backup-key"

    /** أقصى انتظار لقراءة/كتابة الكلمة. العملية العادية بتاخد مللي واحد. */
    private const val KEY_TIMEOUT_SECONDS = 3L

    /** آخر قراءة عدّت المهلة من غير نتيجة — الشاشة بتقولها صريح بدل ما تسأل عن كلمة جديدة. */
    @Volatile
    var lastKeystoreTimedOut: Boolean = false
        private set

    /** للتست بس: اسم الخيط اللي اشتغل عليه الـKeystore آخر مرة. */
    @androidx.annotation.VisibleForTesting
    @Volatile
    internal var lastKeyThread: String? = null

    /** الرسالة اللي بتتقال لما الكلمة المحفوظة ما تتقريش في الوقت. */
    const val TIMEOUT_MESSAGE: String =
        "الجهاز اتأخر في فتح التخزين المحمي، فمش قادر أقرا كلمة السر المحفوظة اللحظة دي. " +
            "الكلمة موجودة زي ما هي — جرّب تاني، ولو فضلت كده اقفل البرنامج وافتحه. " +
            "متكتبش كلمة جديدة: النسخ القديمة مش هتتفتح بيها."

    private fun <T> awayFromMain(block: () -> T): T? {
        val onMain = try {
            android.os.Looper.myLooper() != null &&
                android.os.Looper.myLooper() == android.os.Looper.getMainLooper()
        } catch (e: Throwable) {
            false
        }
        if (!onMain) {
            return try { block() } catch (e: Throwable) { null }
        }
        val future = keyThread.submit(java.util.concurrent.Callable {
            lastKeyThread = Thread.currentThread().name
            block()
        })
        return try {
            future.get(KEY_TIMEOUT_SECONDS, java.util.concurrent.TimeUnit.SECONDS).also {
                lastKeystoreTimedOut = false
            }
        } catch (e: java.util.concurrent.TimeoutException) {
            future.cancel(true)
            lastKeystoreTimedOut = true
            null
        } catch (e: Throwable) {
            lastKeystoreTimedOut = false
            null
        }
    }

    fun saved(ctx: Context): String? =
        awayFromMain { try { SecureStore.get(ctx, KEY) } catch (e: Throwable) { null } }

    fun save(ctx: Context, password: String): Boolean =
        awayFromMain { SecureStore.put(ctx, KEY, password.trim()) } ?: false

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
