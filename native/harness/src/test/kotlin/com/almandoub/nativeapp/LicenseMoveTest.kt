package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **نقل ترخيص قديم على الجهاز الجديد** (قرار مينا، ١ يناير ٢٠٢٧).
 *
 * الكود القديم اتوقّع على بصمة قديمة، والبرنامج الجديد بصمته مختلفة (حزمة ومفتاح توقيع جداد).
 * فالنقل بياخد الكود + البصمة القديمة، يتأكد من التوقيع، ويحفظ ترخيص مربوط بالجهاز الجديد.
 */
class LicenseMoveTest {

    private val oldFp = "WN5M7-PZR5A"
    private val newFp = "ABCDE-FGHIJ"
    private val today = "2027-02-01"

    /** تحقق مزيّف بيسجّل البصمة اللي اتبعتت له — عشان نتأكد إن التحقق على القديمة. */
    private class Recorder {
        var lastDevice: String? = null
        var accept: (String) -> Boolean = { true }
        fun verify(): LicenseVerify = { code, device, _ ->
            lastDevice = device
            if (code.isBlank()) License.Result.Bad("فاضي")
            else if (accept(device)) License.Result.Ok(License.License(code, "2027-12-31", "201227525066", device))
            else License.Result.Bad("الكود غلط أو متعدّل")
        }
    }

    private fun oldLicense(): License.License =
        License.License("V2.201227525066.2027-12-31.SIGNATURE", "2027-12-31", "201227525066", oldFp)

    @Test
    fun moving_binds_the_license_to_this_device_and_verifies_the_old_signature() {
        val rec = Recorder()
        val (moved, reason) = Entitlements.transfer(oldLicense(), newFp, today)
        assertNull(reason)
        assertNotNull(moved)
        assertEquals(newFp, moved!!.device)
        assertEquals(oldFp, moved.movedFrom)
        assertEquals(today, moved.lastSeenDay)

        val state = Entitlements.evaluate(moved, today, newFp, rec.verify())
        assertTrue("الترخيص المتنقل لازم يبقى مدفوع", state.paid)
        assertEquals("التحقق لازم يكون على البصمة القديمة", oldFp, rec.lastDevice)
    }

    @Test
    fun a_moved_license_does_not_work_on_another_device() {
        val (moved, _) = Entitlements.transfer(oldLicense(), newFp, today)
        val state = Entitlements.evaluate(moved, today, "ZZZZZ-YYYYY", Recorder().verify())
        assertTrue("نسخ الترخيص المتنقل على جهاز تاني يبقى مجاني", !state.paid)
    }

    @Test
    fun the_old_signature_still_has_to_hold_every_read() {
        val (moved, _) = Entitlements.transfer(oldLicense(), newFp, today)
        val rec = Recorder().apply { accept = { it == "SOMETHING-ELSE" } }
        val state = Entitlements.evaluate(moved, today, newFp, rec.verify())
        assertTrue("توقيع مش مظبوط = مجاني", !state.paid)
    }

    @Test
    fun transfer_closes_after_the_deadline() {
        val (moved, reason) = Entitlements.transfer(oldLicense(), newFp, "2027-07-01")
        assertNull(moved)
        assertTrue("لازم سبب واضح", reason!!.isNotBlank())
        assertTrue(License.moveOpen("2027-06-30"))
        assertTrue(!License.moveOpen("2027-07-01"))
    }

    @Test
    fun a_license_moved_before_the_deadline_keeps_working_after_it() {
        val (moved, _) = Entitlements.transfer(oldLicense(), newFp, "2027-06-29")
        val rec = Recorder()
        val state = Entitlements.evaluate(moved, "2027-09-15", newFp, rec.verify())
        assertTrue("اللي اتنقل قبل الإغلاق بيفضل شغال", state.paid)
    }

    @Test
    fun the_same_code_does_not_move_twice_on_the_same_device() {
        val (moved, _) = Entitlements.transfer(oldLicense(), newFp, today)
        val (again, reason) = Entitlements.transfer(oldLicense(), newFp, today, moved)
        assertNull(again)
        assertTrue(reason!!.contains("بالفعل"))
    }

    @Test
    fun a_plain_license_without_a_move_still_verifies_on_its_own_device() {
        val plain = StoredLicense("V2.x", "2027-12-31", "201", "AAAAA-BBBBB", today)
        val rec = Recorder()
        val state = Entitlements.evaluate(plain, today, "AAAAA-BBBBB", rec.verify())
        assertTrue(state.paid)
        assertEquals("من غير نقل، التحقق على بصمة الترخيص نفسها", "AAAAA-BBBBB", rec.lastDevice)
    }
}

/**
 * **النقل بتوقيع حقيقي** — مش تحقق مزيّف.
 *
 * الكود هنا **موقّع من برّه التطبيق**: تولّد بمفتاح Ed25519 مستقل (مكتبة `cryptography` في بايثون)،
 * ونفس صيغة الرسالة اللي البرنامج بيستخدمها. الاختبار بيمرّره على `License.verify` نفسها (بمفتاح
 * التحقق بتاعه، مش المفتاح الحقيقي) — يعني اللي بيتقاس هو الكود اللي هيشتغل على الجهاز فعلًا.
 */
class LicenseMoveRealSignatureTest {

    private val pubB64 = "v+su7NzHFgBXTGCfLfozJA13z8eNP+MVR0h7d/J0lpQ="
    private val oldFp = "WN5M7-PZR5A"
    private val newFp = "ABCDE-FGHIJ"
    private val today = "2027-02-01"

    /** موقّع على `almandoub-license-v2|201227525066|2027-12-31|WN5M7PZR5A` لمدة سنة. */
    private val signed = "V2.201227525066.2027-12-31." +
        "BAQ86FQQVTXNPA87T9DMQMWKPBKPCGYLD3KY4TWNC8QUCZS48L74YJDNX7RT3MTN7SJLW4K9Z4S2QFH2ZHTAUXF5G7BJRPB62UZ88AA"

    private fun realVerifier(): LicenseVerify = { c, d, t -> License.verify(c, d, t, pubB64) }

    @Test
    fun the_app_verifies_a_code_signed_outside_the_app() {
        val r = License.verify(signed, oldFp, today, pubB64)
        assertTrue("الكود الموقّع من برّه لازم يتحقق", r is License.Result.Ok)
        assertEquals("2027-12-31", (r as License.Result.Ok).license.expires)
    }

    @Test
    fun the_same_code_alone_is_useless_on_the_new_device() {
        val r = License.verify(signed, newFp, today, pubB64)
        assertTrue("الكود القديم لوحده ما بيتحققش على البصمة الجديدة", r is License.Result.Bad)
    }

    @Test
    fun a_real_signed_code_moves_and_stays_paid() {
        val verified = License.verify(signed, oldFp, today, pubB64)
        assertTrue(verified is License.Result.Ok)
        val (moved, reason) = Entitlements.transfer((verified as License.Result.Ok).license, newFp, today)
        assertNull(reason)
        assertEquals(oldFp, moved!!.movedFrom)
        val state = Entitlements.evaluate(moved, today, newFp, realVerifier())
        assertTrue("بعد النقل لازم يبقى مدفوع على الجهاز الجديد", state.paid)
        val next = Entitlements.evaluate(moved, "2028-01-01", newFp, realVerifier())
        assertTrue("بعد تاريخ الترخيص بيرجع مجاني", !next.paid)
    }

    @Test
    fun one_tampered_character_kills_the_code() {
        // في **نص** التوقيع مش في آخر حرف: آخر حرف في base32 بيحمل بتات حشو، وتغييره ما
        // بيغيّرش الـ٦٤ بايت — يعني مش تعديل حقيقي على التوقيع.
        val at = 40
        val replacement = if (signed[at] == 'A') 'B' else 'A'
        val tampered = signed.substring(0, at) + replacement + signed.substring(at + 1)
        val r = License.verify(tampered, oldFp, today, pubB64)
        assertTrue("الكود المتعدّل بيترفض", r is License.Result.Bad)
    }
}
