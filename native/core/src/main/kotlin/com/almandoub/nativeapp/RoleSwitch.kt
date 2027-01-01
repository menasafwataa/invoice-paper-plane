package com.almandoub.nativeapp

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/**
 * **تغيير دور الجهاز** — أخطر مفتاح في البرنامج: الدور بيفتح الأرباح والأرصدة وإدارة المستخدمين،
 * فمندوب بيغيّر دوره لـ«مالك» بيشوف أرباح مينا ويعدّل أي حاجة.
 *
 * القواعد هنا **نقيّة** (مدخلات داخلة، قرار خارجة) عشان تتختبر من غير شاشة:
 * - صاحب الحساب (المالك) بس اللي بيغيّر الدور.
 * - **رقم سري إلزامي**: مفيش تغيير دور من غير ما يتأكد إن اللي بيدوس هو صاحب الحساب.
 * - الرقم السري بيتحفظ **مُهشَّر** (PBKDF2-SHA256 بملح عشوائي) — ما بيتخزنش نص صريح أبدًا،
 *   والـ4 أرقام لوحدها مش كفاية للهجوم السريع.
 *
 * الشاشات (الإعدادات · الفريق) بتنادي [change] وبتنفّذ بس لما يرجّع `allowed`.
 */
object RoleSwitch {

    /**
     * أقل طول للرقم السري.
     *
     * **٦ من ١ يناير ٢٠٢٧** (قرار مينا): ٤ أرقام = ١٠ آلاف احتمال، والعدّاد في [PinGuard] بيبطّأ
     * المهاجم بس مش بيوقفه. ٦ أرقام = مليون احتمال، ولسه سهلة على صاحب الحساب.
     * الأرقام القديمة (٤) اللي متسجلة على الأجهزة **لسه شغالة** — التغيير على الجديد بس.
     */
    const val PIN_MIN = 6

    /** عدد تكرارات الهش: بطيء على المهاجم، ملموس على التليفون (أقل من ١٠٠ مللي). */
    const val ITERATIONS = 120_000

    data class Decision(val allowed: Boolean, val reason: String?) {
        val denied: Boolean get() = !allowed
    }

    /**
     * القرار: هل يتغيّر الدور؟
     * [actor] الدور الحالي على الجهاز، [next] المطلوب، [pinSet] فيه رقم سري متسجل،
     * [pinOk] الرقم اللي اتكتب مطابق للمخزّن.
     */
    fun change(actor: Role, next: Role, pinSet: Boolean, pinOk: Boolean): Decision {
        if (actor != Role.OWNER) {
            return Decision(false, "تغيير دور الجهاز لصاحب الحساب بس — الدور الحالي: ${actor.label}.")
        }
        if (next == actor) return Decision(false, "الدور هو هو — مفيش حاجة تتغيّر.")
        if (!pinSet) return Decision(false, "اعمل رقم سري لصاحب الحساب الأول، وبعدها تقدر تغيّر الدور.")
        if (!pinOk) return Decision(false, "الرقم السري غلط — الدور ما اتغيّرش.")
        return Decision(true, null)
    }

    /** مشكلة في الرقم السري الجديد، أو `null` لو مقبول. */
    fun pinProblem(pin: String): String? {
        val clean = pin.trim()
        if (clean.length < PIN_MIN) return "الرقم السري $PIN_MIN أرقام على الأقل."
        if (clean.any { it !in '0'..'9' }) return "الرقم السري أرقام بس."
        if (clean.toSet().size == 1) return "رقم سري زي 0000 ما ينفعش — اختار رقم مش سهل."
        return null
    }

    /** ملح عشوائي جديد لكل رقم سري. */
    fun newSalt(): String {
        val bytes = ByteArray(16)
        SecureRandom().nextBytes(bytes)
        return Base64.getEncoder().encodeToString(bytes)
    }

    /** هش الرقم السري بالملح — PBKDF2-SHA256. */
    fun hash(pin: String, saltB64: String): String {
        val salt = try {
            Base64.getDecoder().decode(saltB64)
        } catch (e: Throwable) {
            ByteArray(16)
        }
        val spec = PBEKeySpec(pin.trim().toCharArray(), salt, ITERATIONS, 256)
        val key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
        return Base64.getEncoder().encodeToString(key)
    }

    /** مقارنة بوقت ثابت — الفرق الزمني ما يقولش للمهاجم إيه أول رقم صح. */
    fun matches(pin: String, saltB64: String, storedHash: String): Boolean {
        if (storedHash.isBlank()) return false
        val candidate = hash(pin, saltB64).toByteArray(Charsets.UTF_8)
        val stored = storedHash.toByteArray(Charsets.UTF_8)
        return MessageDigest.isEqual(candidate, stored)
    }
}
