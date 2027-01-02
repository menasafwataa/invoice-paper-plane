package com.almandoub.nativeapp

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import java.util.WeakHashMap

/**
 * **فتح البرنامج بقفل شاشة الموبايل** (قرار مينا، ٢ يناير ٢٠٢٧).
 *
 * الترتيب: **بصمة** ← **قفل شاشة الموبايل** ← **رقم البرنامج**. والرقم السري ما يبقاش سبب في
 * قفل حد على شغله — قفل الشاشة دايماً مخرج، ووراه النسخة الاحتياطية.
 *
 * **ليه قفل شاشة النظام مش نافذة بصمة مخصوصة:** كل شاشات البرنامج `Activity` عادية (مش
 * `FragmentActivity`)، ونافذة البصمة في النظام على أندرويد ٩+ ليها واجهات بتتغير بين الإصدارات
 * (`setAllowedAuthenticators` من ٣٠، و`setDeviceCredentialAllowed` قبلها ومهجورة بعدها). قفل
 * شاشة النظام بيعرض **البصمة الأول** لو مسجّلة، ورقم/نمط الجهاز بدالها — نفس التجربة اللي مينا
 * طلبها، من غير أي مكتبة خارجية، وشغال من أندرويد ٥.
 *
 * **وده مش تشفير**: قفل الشاشة ده بوابة دخول للبرنامج، مش مفتاح للقاعدة.
 */
object Biometrics {

    /** فيه قفل شاشة (بصمة/رقم/نمط) على الجهاز؟ */
    fun available(activity: Activity): Boolean = try {
        val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        km != null && km.isDeviceSecure
    } catch (e: Throwable) {
        false
    }

    /** اسم متوافق مع الشاشات: «بصمة» = قفل شاشة الجهاز (اللي بيعرض البصمة الأول). */
    fun canUseFingerprint(activity: Activity): Boolean = available(activity)

    fun canUseDeviceCredential(activity: Activity): Boolean = available(activity)

    /**
     * **يفتح نافذة قفل شاشة الموبايل** (بصمة ← رقم/نمط الجهاز).
     * [onOk] لما يفتح، و[onFail] لما يتلغى — والرقم السري لسه بديل في الحالتين.
     */
    fun prompt(
        activity: Activity,
        title: String,
        subtitle: String,
        allowDeviceCredential: Boolean,
        onOk: () -> Unit,
        onFail: (String) -> Unit,
    ) {
        val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
        val intent: Intent? = try {
            km?.createConfirmDeviceCredentialIntent(title, subtitle)
        } catch (e: Throwable) {
            null
        }
        if (intent == null) {
            onFail("مفيش قفل شاشة على التليفون")
            return
        }
        try {
            pending[activity] = onOk to onFail
            activity.startActivityForResult(intent, REQ_CREDENTIAL)
        } catch (e: Throwable) {
            pending.remove(activity)
            onFail(e.message ?: "مش قادر أفتح شاشة القفل")
        }
    }

    /** نتيجة نافذة القفل — الشاشة بتناديها من `onActivityResult`. */
    fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int): Boolean {
        if (requestCode != REQ_CREDENTIAL) return false
        val pair = pending.remove(activity)
        if (resultCode == Activity.RESULT_OK) pair?.first?.invoke() else pair?.second?.invoke("اتلغت")
        return true
    }

    private const val REQ_CREDENTIAL = 9911

    /** الطلبات المعلّقة — `WeakHashMap` عشان ما نمسكش Activity بعد ما تقفل. */
    private val pending = WeakHashMap<Activity, Pair<() -> Unit, (String) -> Unit>>()

    /** نص جاهز لما الجهاز مفيهوش قفل شاشة. */
    fun missingMessage(activity: Activity): String = if (!available(activity)) {
        "التليفون ده مفيهوش قفل شاشة (بصمة أو رقم أو نمط). سجّلها من إعدادات الموبايل، " +
            "أو كمّل بالرقم السري — والنسخة الاحتياطية على درايف هي طريقك لو الرقم ضاع."
    } else ""
}
