package com.almandoub.nativeapp

import java.security.MessageDigest
import java.util.Base64

/**
 * **أكواد التفعيل — منقولة من البرنامج الحالي حرف بحرف** (`src/lib/license.ts`).
 *
 * - الصيغة: `V2.<رقم الموبايل>.<سنة-شهر-يوم>.<توقيع base32>`.
 * - الرسالة الموقّعة: `almandoub-license-v2|<phone>|<expires>|<fingerprint>`.
 * - التوقيع Ed25519، و**المفتاح العام بس هو اللي جوه البرنامج**؛ المفتاح الخاص برّه ومينفعش
 *   يتعمل بيه كود من الـAPK.
 * - البصمة: أول ١٠ حروف base32 من SHA-256 لرقم الجهاز، مقسومة `XXXXX-XXXXX`.
 * - الترخيص بيتجدد بالدفع شهر وراء شهر، وبيتبعت `expires` جوه الكود نفسه.
 *
 * قاعدة مينا: **التحديث ما بيشيلش تفعيل مدفوع** — الترخيص بيتحفظ على الجهاز وبيتحقق منه
 * بالبصمة المخزّنة معاه، مش ببصمة تتغير مع تحديث البرنامج.
 */
object License {

    /** مفتاح التحقق العام (٣٢ بايت base64). ده مفتاح تحقق بس: مفيش سر جوه التطبيق. */
    const val PUBLIC_KEY_B64 = "Rw6XfsiVP3faOw3aixPHqynre19CyORMrSwgkgSJtPM="

    const val CODE_VERSION = "V2"

    /**
     * **آخر يوم نقبل فيه نقل ترخيص قديم** (قرار مينا، ١ يناير ٢٠٢٧).
     *
     * البرنامج الجديد حزمة تانية (`com.almandoub.nativeapp`) ومتوقّع بمفتاح تاني، فبصمة الجهاز
     * اللي الكود القديم اتوقّع عليها بقت مختلفة — يعني الكود القديم عمره ما هيتحقق على البصمة
     * الجديدة. عشان كده فيه مسار نقل محدود بوقت: الكود القديم + بصمته القديمة يبقى يتحوّل لترخيص
     * مربوط بجهاز النهاردة. بعد التاريخ ده المسار بيتقفل، واللي جوه بيشتغل لحد تاريخه.
     */
    const val MOVE_UNTIL = "2027-06-30"

    /** مسار النقل مفتوح النهاردة؟ */
    fun moveOpen(todayIso: String): Boolean = todayIso.isNotEmpty() && todayIso <= MOVE_UNTIL

    private const val B32 = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"

    data class License(val code: String, val expires: String, val phone: String, val device: String)

    sealed class Result {
        data class Ok(val license: License) : Result()
        data class Bad(val reason: String) : Result()
    }

    /** الشرطة بتتشال من أول وآخر الكود بس — التاريخ نفسه فيه شرطتين. */
    fun normalize(raw: String): String {
        val latin = StringBuilder()
        for (ch in raw) {
            latin.append(
                when (ch) {
                    in '٠'..'٩' -> ('0' + (ch - '٠'))
                    else -> ch
                }
            )
        }
        return latin.toString()
            .uppercase()
            .replace(Regex("[\\s\\u200f\\u200e]+"), "")
            .trim('-')
    }

    private fun fromBase32(text: String): ByteArray {
        var bits = 0
        var value = 0
        val out = ArrayList<Byte>()
        for (ch in text.uppercase()) {
            val idx = B32.indexOf(ch)
            if (idx < 0) continue
            value = (value shl 5) or idx
            bits += 5
            if (bits >= 8) {
                out.add(((value ushr (bits - 8)) and 0xff).toByte())
                bits -= 8
            }
        }
        return out.toByteArray()
    }

    fun toBase32(bytes: ByteArray): String {
        var bits = 0
        var value = 0
        val out = StringBuilder()
        for (b in bytes) {
            value = (value shl 8) or (b.toInt() and 0xff)
            bits += 8
            while (bits >= 5) {
                out.append(B32[(value ushr (bits - 5)) and 31])
                bits -= 5
            }
        }
        if (bits > 0) out.append(B32[(value shl (5 - bits)) and 31])
        return out.toString()
    }

    /** البصمة اللي بتتعرض للعميل: أول ١٠ حروف، `XXXXX-XXXXX`. */
    fun fingerprintOf(rawDeviceId: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(rawDeviceId.toByteArray(Charsets.UTF_8))
        val text = toBase32(digest).take(10)
        return text.take(5) + "-" + text.drop(5)
    }

    /** البصمة زي ما بتدخل في الحساب: من غير الشرطة. */
    fun fingerprintKey(fp: String): String = fp.replace(Regex("[^A-Z0-9]", RegexOption.IGNORE_CASE), "").uppercase()

    private fun messageOf(phone: String, expires: String, device: String): ByteArray =
        "almandoub-license-v2|$phone|$expires|$device".toByteArray(Charsets.UTF_8)

    private fun publicKeyBytes(b64: String): ByteArray? = try {
        val bytes = Base64.getDecoder().decode(b64.trim())
        if (bytes.size == 32) bytes else null
    } catch (e: Throwable) {
        null
    }

    /**
     * تحقق Ed25519 **بحساب جوه التطبيق** (`Ed25519.verify`) مش بمزوّد أندرويد: أندرويد ما عندوش
     * Ed25519 قبل أندرويد ١٣، وكان كود سليم بيترفض على تليفونات أقدم. الحساب مستقل عن النسخة.
     */
    private fun verifySignature(signature: ByteArray, message: ByteArray, key: ByteArray): Boolean =
        Ed25519.verify(signature, message, key)

    /**
     * التحقق من كود. `device` هي البصمة اللي الكود اتوقّع عليها (المخزّنة مع الترخيص، مش بصمة
     * تتغيّر مع تحديث البرنامج)، و`todayIso` يوم النهاردة `yyyy-MM-dd` في القاهرة.
     */
    fun verify(
        raw: String,
        device: String,
        todayIso: String,
        publicKeyB64: String = PUBLIC_KEY_B64,
    ): Result {
        val code = normalize(raw)
        if (code.isEmpty()) return Result.Bad("اكتب الكود الأول.")
        val parts = code.split(".")
        if (parts.size == 3) return Result.Bad("الكود ده من النسخة القديمة ومبقاش بيشتغل. اطلب كود جديد.")
        if (parts.size != 4 || parts[0] != CODE_VERSION) {
            return Result.Bad("الكود مش مظبوط. بيبدأ بـ V2 وبعده رقم الموبايل ثم تاريخ ثم توقيع طويل.")
        }
        val phone = parts[1]
        val expires = parts[2]
        val sig = parts[3]
        if (!Regex("^\\d{8,15}$").matches(phone)) return Result.Bad("رقم الموبايل اللي في الكود مش مظبوط.")
        if (!Regex("^\\d{4}-\\d{2}-\\d{2}$").matches(expires)) return Result.Bad("تاريخ الانتهاء اللي في الكود مش مظبوط.")
        val key = publicKeyBytes(publicKeyB64)
            ?: return Result.Bad("التفعيل مش جاهز على النسخة دي لسه. حدّث البرنامج وجرّب تاني.")
        val signature = fromBase32(sig)
        val valid = signature.size == 64 &&
            verifySignature(signature, messageOf(phone, expires, fingerprintKey(device)), key)
        if (!valid) {
            return Result.Bad(
                "الكود غلط أو متعدّل، أو معمول لجهاز تاني. راجع الحروف والأرقام، واتأكد إن البصمة اللي بعتها هي بصمة الجهاز ده."
            )
        }
        // **الكود اللي خلص ما بيفتحش**: المقارنة باليوم في القاهرة.
        if (expires < todayIso) return Result.Bad("الكود ده انتهت صلاحيته في " + Paper.ltr(expires) + ". محتاج كود جديد.")
        return Result.Ok(License(code, expires, phone, device))
    }
}
