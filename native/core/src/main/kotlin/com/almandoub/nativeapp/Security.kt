package com.almandoub.nativeapp

import java.security.SecureRandom

/**
 * **الأمان** (طلب مينا، ٢ يناير ٢٠٢٧): الرقم السري · كود الاسترجاع · القفل بعد مدة · إخفاء المبالغ.
 *
 * القواعد اللي الملف ده بيحرسها — وكلها من كلامه بالنص:
 *
 * ١) **الرقم السري مُهشَّر بملح** (PBKDF2-SHA256، نفس [RoleSwitch] بتاع أكواد الأعضاء). مفيش رقم
 *    صريح في أي مكان.
 * ٢) **مفيش كود استرجاع** (مينا رفضه بالنص: «لا ممكن الرقم يضيع اللي من ثمان ارقام»). الطريق
 *    الوحيد لو الرقم اتنسي: **قفل شاشة الموبايل** (بصمة أو رقم/نمط الجهاز) عن طريق
 *    `BiometricPrompt` بـ`DEVICE_CREDENTIAL` — وبعدها رقم جديد للبرنامج. ولو التليفون نفسه مفيهوش
 *    قفل: إعادة تركيب + استرجاع نسخة احتياطية (والنسخة مش مربوطة بالرقم).
 * ٣) **مفيش مسح بيانات أبدًا** — لا بعد ٥ محاولات ولا بعد أي عدد. الغلط بيوقف على تهدئة
 *    ([PinGuard]) وخلاص.
 * ٤) **القفل بعد مدة**: فورًا · دقيقة · ٥ · ٣٠.
 * ٥) **إخفاء المبالغ**: مفتاح واحد بيحوّل كل رقم مالي على الشاشة لنجوم — من غير ما يلمس
 *    المطبوعات ولا الملفات المصدّرة (دي بتروح بـ`Paper.amount` مش `Tokens.money`).
 */
object Security {

    const val PIN_MIN = 4
    const val PIN_MAX = 6

    /** الرقم السري المحفوظ: هش + ملح. */
    data class Stored(val hash: String, val salt: String)

    /** الرقم صالح؟ أرقام بس، من ٤ لـ٦. */
    fun validPin(pin: String): Boolean =
        pin.length in PIN_MIN..PIN_MAX && pin.all { it in '0'..'9' }

    /** تهشير رقم جديد، أو `null` لو الرقم مش صالح. */
    fun newPin(pin: String): Stored? {
        if (!validPin(pin)) return null
        val salt = RoleSwitch.newSalt()
        return Stored(RoleSwitch.hash(pin, salt), salt)
    }

    /** الرقم مطابق للمحفوظ؟ */
    fun matches(pin: String, stored: Stored): Boolean =
        pin.isNotEmpty() && stored.hash.isNotEmpty() && RoleSwitch.matches(pin, stored.salt, stored.hash)

    /** **القفل بعد مدة** — الاختيارات اللي مينا طلبها بالنص. */
    enum class LockAfter(val label: String, val ms: Long) {
        IMMEDIATELY("فورًا", 0L),
        ONE_MINUTE("دقيقة", 60_000L),
        FIVE_MINUTES("٥ دقايق", 5 * 60_000L),
        THIRTY_MINUTES("٣٠ دقيقة", 30 * 60_000L),
    }

    /** لازم يطلب الرقم دلوقتي؟ (آخر نشاط أقدم من المدة المختارة) */
    fun shouldLock(nowMs: Long, lastActiveMs: Long, after: LockAfter): Boolean {
        if (lastActiveMs <= 0L) return false
        if (nowMs < lastActiveMs) return false // ساعة رجعت لورا: مش بنقفل على المستخدم
        return nowMs - lastActiveMs >= after.ms
    }

    /** **إخفاء المبالغ على الشاشات** — نجوم بدل الرقم. المطبوعات والمصدَّر مش متأثرين. */
    const val MASK = "••••"
}
