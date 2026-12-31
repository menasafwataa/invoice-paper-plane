package com.almandoub.nativeapp

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.Signature
import kotlin.random.Random

/**
 * **التحقق من Ed25519 لازم يطابق JDK بالحرف**: ١٥٠ مفتاح ورسالة عشوائية، كل توقيع صحيح بيتقبل،
 * وأي تغيير بايت في التوقيع أو الرسالة بيترفض. وقبول كود غلط هنا **فادح**، فالاختبار بيرفض كمان
 * كل شكل غلط ممكن (طول غلط، نقطة مش على المنحنى، S خارج المدى).
 */
abstract class Ed25519Contract {

    private fun sign(kp: KeyPair, msg: ByteArray): ByteArray {
        val s = Signature.getInstance("Ed25519")
        s.initSign(kp.private)
        s.update(msg)
        return s.sign()
    }

    private fun rawPub(kp: KeyPair): ByteArray = kp.public.encoded.takeLast(32).toByteArray()

    @Test
    fun matches_the_jdk_on_random_keys_and_messages() {
        val rnd = Random(20261231)
        val gen = KeyPairGenerator.getInstance("Ed25519")
        var accepted = 0
        var rejectedTampered = 0
        repeat(150) {
            val kp = gen.generateKeyPair()
            val msg = ByteArray(rnd.nextInt(0, 64)).also { rnd.nextBytes(it) }
            val sig = sign(kp, msg)
            val pub = rawPub(kp)
            if (Ed25519.verify(sig, msg, pub)) accepted++
            // تغيير بايت واحد في التوقيع لازم يترفض
            val bad = sig.copyOf()
            val at = rnd.nextInt(0, 64)
            bad[at] = (bad[at].toInt() xor 0x01).toByte()
            if (!Ed25519.verify(bad, msg, pub)) rejectedTampered++
            // وتغيير الرسالة لازم يترفض
            val otherMsg = msg.copyOf() + byteArrayOf(1)
            if (!Ed25519.verify(sig, otherMsg, pub)) rejectedTampered++
            // ومفتاح تاني ما بيتقبلش
            val otherPub = rawPub(gen.generateKeyPair())
            if (!Ed25519.verify(sig, msg, otherPub)) rejectedTampered++
        }
        assertTrue("كل توقيع صحيح لازم يتقبل", accepted == 150)
        assertTrue("كل تعديل لازم يترفض", rejectedTampered == 450)
    }

    @Test
    fun every_malformed_shape_is_rejected() {
        val kp = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
        val pub = rawPub(kp)
        val msg = "almandoub-license-v2|201227525066|2027-01-31|ABCDEFGHIJ".toByteArray()
        val sig = sign(kp, msg)
        assertTrue(Ed25519.verify(sig, msg, pub))

        assertFalse("توقيع قصير", Ed25519.verify(sig.copyOf(63), msg, pub))
        assertFalse("توقيع طويل", Ed25519.verify(sig + byteArrayOf(0), msg, pub))
        assertFalse("مفتاح قصير", Ed25519.verify(sig, msg, pub.copyOf(31)))
        assertFalse("مفتاح فاضي", Ed25519.verify(sig, msg, ByteArray(0)))
        assertFalse("مفتاح عشوائي", Ed25519.verify(sig, msg, ByteArray(32).also { Random(7).nextBytes(it) }))

        // S أكبر من L ⇒ مرفوض (منع التوقيعات القابلة للتعديل)
        val big = sig.copyOf()
        for (i in 32 until 64) big[i] = 0xFF.toByte()
        assertFalse("S خارج المدى", Ed25519.verify(big, msg, pub))

        // رسالة مختلفة بنفس التوقيع
        assertFalse("رسالة مختلفة", Ed25519.verify(sig, msg + "x".toByteArray(), pub))
        // تاريخ متغيّر في الرسالة
        val changed = String(msg).replace("2027-01-31", "2027-02-28").toByteArray()
        assertFalse("تاريخ متغيّر", Ed25519.verify(sig, changed, pub))
    }

    /** نفس الكود بيتحقق منه بنفس النتيجة على نسختين مختلفتين من أندرويد. */
    @Test
    fun a_licence_code_verifies_the_same_on_this_api_level() {
        val kp = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
        val pub = java.util.Base64.getEncoder().encodeToString(rawPub(kp))
        val fp = "ABCDE-FGHIJ"
        val msg = "almandoub-license-v2|201227525066|2027-01-31|${License.fingerprintKey(fp)}"
        val sig = License.toBase32(sign(kp, msg.toByteArray()))
        val code = "V2.201227525066.2027-01-31.$sig"
        assertTrue(License.verify(code, fp, "2026-12-31", pub) is License.Result.Ok)
        assertTrue(License.verify(code, "ZZZZZ-ZZZZZ", "2026-12-31", pub) is License.Result.Bad)
        assertTrue(License.verify(code, fp, "2027-02-01", pub) is License.Result.Bad)
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [26])
class Ed25519Api26Test : Ed25519Contract()

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class Ed25519Api34Test : Ed25519Contract()
