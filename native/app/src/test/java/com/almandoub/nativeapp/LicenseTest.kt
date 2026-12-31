package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyPairGenerator
import java.security.Signature
import java.util.Base64

/**
 * **أكواد التفعيل**: توقيع Ed25519 بمفتاح عام بس جوه البرنامج، مربوط بالموبايل والبصمة،
 * وصالح لحد تاريخ. الاختبار بيعمل مفتاح بنفسه ويوقّع رسايل بنفس صيغة الويب.
 */
class LicenseTest {

    private val keys = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()

    private fun pubB64(): String = Base64.getEncoder().encodeToString(
        // آخر ٣٢ بايت من المفتاح المشفّر = المفتاح الخام
        keys.public.encoded.takeLast(32).toByteArray(),
    )

    private fun sign(phone: String, expires: String, fp: String): String {
        val msg = "almandoub-license-v2|$phone|$expires|${License.fingerprintKey(fp)}"
        val sig = Signature.getInstance("Ed25519")
        sig.initSign(keys.private)
        sig.update(msg.toByteArray(Charsets.UTF_8))
        return License.toBase32(sig.sign())
    }

    private fun code(phone: String = "201227525066", expires: String = "2027-01-31", fp: String = "ABCDE-FGHIJ") =
        "V2.$phone.$expires.${sign(phone, expires, fp)}"

    @Test
    fun a_code_signed_for_this_device_and_phone_is_accepted() {
        val r = License.verify(code(), "ABCDE-FGHIJ", "2026-12-31", pubB64())
        assertTrue(r is License.Result.Ok)
        val lic = (r as License.Result.Ok).license
        assertEquals("2027-01-31", lic.expires)
        assertEquals("201227525066", lic.phone)
    }

    @Test
    fun a_code_for_another_device_is_rejected() {
        val r = License.verify(code(fp = "ABCDE-FGHIJ"), "ZZZZZ-ZZZZZ", "2026-12-31", pubB64())
        assertTrue(r is License.Result.Bad)
    }

    @Test
    fun a_tampered_code_is_rejected() {
        val good = code()
        // **التحريف في نص التوقيع مش في آخره**: آخر حرف في base32 شايل ٢ بت بس من ٥،
        // فتغييره لبعض الحروف بيرجّع نفس الـ٦٤ بايت — يعني الكود لسه سليم والتست كان بيفشل
        // عشوائيًا حسب المفتاح. التحريف هنا بيغيّر بايت حقيقي.
        val sigStart = good.lastIndexOf('.') + 1
        val mid = sigStart + (good.length - sigStart) / 2
        val tampered = good.substring(0, mid) +
            (if (good[mid] == 'A') "B" else "A") + good.substring(mid + 1)
        assertTrue("التحريف لازم يغيّر الكود فعلًا", tampered != good)
        assertTrue(License.verify(tampered, "ABCDE-FGHIJ", "2026-12-31", pubB64()) is License.Result.Bad)
        // ورقم موبايل متغيّر في الكود نفسه ما بيمشيش
        val otherPhone = good.replace("201227525066", "201000000000")
        assertTrue(License.verify(otherPhone, "ABCDE-FGHIJ", "2026-12-31", pubB64()) is License.Result.Bad)
    }

    @Test
    fun an_expired_code_is_rejected() {
        val r = License.verify(code(expires = "2026-12-01"), "ABCDE-FGHIJ", "2026-12-31", pubB64())
        assertTrue(r is License.Result.Bad)
        assertTrue((r as License.Result.Bad).reason.contains("انتهت"))
    }

    @Test
    fun the_old_three_part_code_is_rejected_with_a_clear_reason() {
        val r = License.verify("V1.123.SIG", "ABCDE-FGHIJ", "2026-12-31", pubB64())
        assertTrue(r is License.Result.Bad)
        assertTrue((r as License.Result.Bad).reason.contains("النسخة القديمة"))
    }

    @Test
    fun arabic_digits_and_spaces_are_normalized() {
        val c = code()
        assertEquals(c, License.normalize("  " + c.lowercase() + "  "))
        // رقم عربي في الكود بيتحوّل لاتيني
        assertTrue(License.normalize("V2.٢٠١٢٢٧٥٢٥٠٦٦.٢٠٢٧-٠١-٣١.X").contains("201227525066"))
    }

    @Test
    fun the_fingerprint_is_ten_chars_with_a_dash() {
        val fp = License.fingerprintOf("android:abc123")
        assertEquals(11, fp.length)
        assertEquals('-', fp[5])
        // ثابتة على نفس الجهاز
        assertEquals(fp, License.fingerprintOf("android:abc123"))
    }

    /** المفتاح اللي في البرنامج مفتاح تحقق حقيقي (٣٢ بايت) — ومفيش مفتاح خاص جوه التطبيق. */
    @Test
    fun the_shipped_public_key_is_a_valid_32_byte_key() {
        val raw = Base64.getDecoder().decode(License.PUBLIC_KEY_B64)
        assertEquals(32, raw.size)
        // كود موقّع بمفتاح تاني ما بيتقبلش بالمفتاح اللي في البرنامج
        assertTrue(License.verify(code(), "ABCDE-FGHIJ", "2026-12-31") is License.Result.Bad)
    }

    /**
     * **الدليل اللي بيطلبوه**: نفس الكود، مرة سليم ومرة محرّف في نص التوقيع —
     * لازم الأول يتقبل والتاني يترفض بسببه. لو التست بقى بيكدب، ده اللي هيكشفه.
     */
    @Test
    fun a_valid_code_is_accepted_and_the_same_code_tampered_in_the_middle_is_rejected() {
        val good = code()
        val valid = License.verify(good, "ABCDE-FGHIJ", "2026-12-31", pubB64())
        val sigStart = good.lastIndexOf('.') + 1
        val mid = sigStart + (good.length - sigStart) / 2
        val tampered = good.substring(0, mid) + (if (good[mid] == 'A') "B" else "A") + good.substring(mid + 1)
        val bad = License.verify(tampered, "ABCDE-FGHIJ", "2026-12-31", pubB64())
        println("VALID-CODE -> " + (if (valid is License.Result.Ok) "مقبول" else "مرفوض"))
        println("TAMPERED-CODE -> " + (if (bad is License.Result.Bad) "مرفوض: " + bad.reason else "مقبول"))
        assertTrue("الكود السليم لازم يتقبل", valid is License.Result.Ok)
        assertTrue("المحرّف لازم يترفض", bad is License.Result.Bad)
    }
}
