package com.almandoub.nativeapp

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **فحص توقيع الـAPK**: نسخة متوقّعة بمفتاح تاني = الميزات المدفوعة مقفولة.
 * وبناء محلي من غير بصمة متوقعة **ما بيقفلش حاجة** (ما نكسرش البرنامج على حد).
 */
class IntegrityTest {

    private val release = "a1b2c3d4e5f60718293a4b5c6d7e8f90112233445566778899aabbccddeeff00"

    @Test
    fun a_rebuilt_apk_signed_with_another_key_is_refused() {
        val r = Integrity.check(listOf("ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"), release)
        assertTrue(r is Integrity.Result.Mismatch)
        assertFalse("ما بيفتحش المدفوع", Integrity.allowsPaid(r))
    }

    @Test
    fun the_real_signature_is_accepted_even_with_colons_or_upper_case() {
        val r = Integrity.check(
            listOf("A1:B2:C3:D4:E5:F6:07:18:29:3A:4B:5C:6D:7E:8F:90:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00"),
            release,
        )
        assertTrue(r is Integrity.Result.Verified)
        assertTrue(Integrity.allowsPaid(r))
    }

    @Test
    fun a_local_build_without_an_expected_fingerprint_does_not_lock_anything() {
        val r = Integrity.check(listOf("anything"), "")
        assertTrue(r is Integrity.Result.NotConfigured)
        assertTrue(Integrity.allowsPaid(r))
    }

    @Test
    fun an_app_that_cannot_read_its_own_signature_is_unknown_not_tampered() {
        // «مش عارف أقرا التوقيع» ≠ «مزوّرة»: ما بنقفلش ميزات عميل دافع بسبب رفض من النظام.
        val r = Integrity.check(emptyList(), release)
        assertTrue(r is Integrity.Result.Unknown)
        assertTrue("ما بيقفلش المدفوع", Integrity.allowsPaid(r))
        assertFalse("ومش Verified برضه", r is Integrity.Result.Verified)
    }

    @Test
    fun a_signature_that_is_present_and_wrong_is_still_refused() {
        val r = Integrity.check(listOf("00".repeat(32)), release)
        assertTrue(r is Integrity.Result.Mismatch)
        assertFalse(Integrity.allowsPaid(r))
    }

    @Test
    fun several_accepted_fingerprints_are_supported() {
        val other = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff"
        val r = Integrity.check(listOf(other), "$release,$other")
        assertTrue(r is Integrity.Result.Verified)
    }
}
