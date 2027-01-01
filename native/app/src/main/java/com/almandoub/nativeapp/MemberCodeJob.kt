package com.almandoub.nativeapp

import android.os.Handler
import android.os.Looper

/**
 * **توليد كود دخول العضو بره خيط الواجهة** (١ يناير ٢٠٢٧).
 *
 * `BackupStore.setMemberCode` بيتأكد إن الكود مش مستخدم عند عضو تاني، والهش بقى PBKDF2-SHA256
 * بملح لكل عضو (١٢٠ ألف تكرار) — يعني الفحص بيكلّف **هشّة كاملة لكل عضو**. عشرة أعضاء على خيط
 * الواجهة = تجميد محسوس في الشاشة، ومينا معياره إن كل حركة تحت ثانية.
 *
 * القاعدة: التوليد والفحص والحفظ على خيط اسمه [THREAD_NAME]، والنتيجة بترجع على الخيط الرئيسي
 * عشان تتعرض. [lastThread] بيتقرا من التست عشان يتأكد إن الشغل مشي على الخيط ده فعلًا.
 */
object MemberCodeJob {

    /** اسم الخيط — ثابت عشان التست يتحقق منه. */
    const val THREAD_NAME = "almandoub-member-code"

    /** آخر خيط اتولّد عليه كود — بيتقرا من التست بس. */
    @Volatile
    var lastThread: String? = null

    /** ٦ أرقام من غير ٠ و١ — بتتقال على التليفون من غير لبس. */
    fun newCode(): String {
        val digits = "23456789"
        val rnd = java.security.SecureRandom()
        val sb = StringBuilder()
        repeat(6) { sb.append(digits[rnd.nextInt(digits.length)]) }
        return sb.toString()
    }

    /**
     * بيولّد كود جديد ويحفظه، وبيرجّع (الكود، الخطأ) على الخيط الرئيسي — واحد منهم بس فيه قيمة.
     * [onDone] بيتنادى مرة واحدة، على الـmain، حتى لو الحفظ رفض الكود.
     */
    fun issue(
        store: BackupStore,
        actor: Role,
        memberId: String,
        onDone: (code: String?, error: String?) -> Unit,
    ) {
        val main = Handler(Looper.getMainLooper())
        val work = Thread {
            lastThread = Thread.currentThread().name
            var code: String? = null
            val error: String? = try {
                val fresh = newCode()
                code = fresh
                // الفحص (PBKDF2 لكل عضو) + الحفظ — بره الـmain.
                store.setMemberCode(actor, memberId, fresh, null)
            } catch (e: Throwable) {
                code = null
                e.message ?: "ماقدرتش أعمل الكود"
            }
            main.post { onDone(code, error) }
        }
        work.name = THREAD_NAME
        work.isDaemon = true
        work.start()
    }
}
