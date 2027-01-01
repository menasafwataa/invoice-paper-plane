package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **تغيير دور الجهاز**: مندوب بيدوس «مالك» لازم يترفض والدور يفضل زي ما هو.
 * والتغيير من المالك لازم رقم سري صح — مش دوسة.
 */
class RoleSwitchTest {

    @Test
    fun a_rep_can_never_make_himself_owner() {
        val d = RoleSwitch.change(Role.REP, Role.OWNER, pinSet = true, pinOk = true)
        assertTrue("مرفوض", d.denied)
        assertTrue("السبب بيقول إنه لصاحب الحساب", d.reason!!.contains("صاحب الحساب"))
        // حتى لو الرقم السري صح: الدور نفسه مش من حقه
        assertTrue(RoleSwitch.change(Role.REP, Role.MANAGER, true, true).denied)
        assertTrue(RoleSwitch.change(Role.SUPERVISOR, Role.OWNER, true, true).denied)
    }

    @Test
    fun the_owner_cannot_change_the_role_without_a_pin() {
        val d = RoleSwitch.change(Role.OWNER, Role.REP, pinSet = false, pinOk = false)
        assertTrue(d.denied)
        assertTrue(d.reason!!.contains("رقم سري"))
    }

    @Test
    fun a_wrong_pin_keeps_the_role() {
        val d = RoleSwitch.change(Role.OWNER, Role.REP, pinSet = true, pinOk = false)
        assertTrue(d.denied)
        assertTrue(d.reason!!.contains("غلط"))
    }

    @Test
    fun the_owner_with_the_right_pin_changes_the_role() {
        val d = RoleSwitch.change(Role.OWNER, Role.REP, pinSet = true, pinOk = true)
        assertTrue(d.allowed)
        assertNull(d.reason)
        // نفس الدور = مفيش حاجة تتغيّر (وما بيتقالش «تم» على حاجة ما حصلتش)
        assertTrue(RoleSwitch.change(Role.OWNER, Role.OWNER, true, true).denied)
    }

    @Test
    fun the_pin_is_stored_hashed_with_a_salt_and_never_in_clear() {
        val salt = RoleSwitch.newSalt()
        val h = RoleSwitch.hash("4821", salt)
        assertFalse("مش الرقم زي ما هو", h.contains("4821"))
        assertTrue("الرقم الصح بيطابق", RoleSwitch.matches("4821", salt, h))
        assertFalse("رقم غلط ما بيطابقش", RoleSwitch.matches("4822", salt, h))
        // نفس الرقم بملح تاني = هش مختلف (الملح بيمنع جدول جاهز)
        assertFalse(RoleSwitch.hash("4821", RoleSwitch.newSalt()) == h)
        assertFalse("هش فاضي ما يطابقش", RoleSwitch.matches("4821", salt, ""))
    }

    @Test
    fun weak_pins_are_refused() {
        assertEquals("قصير", true, RoleSwitch.pinProblem("12") != null)
        assertEquals("حروف", true, RoleSwitch.pinProblem("12ab") != null)
        assertEquals("رقم واحد مكرر", true, RoleSwitch.pinProblem("000000") != null)
        // **٤ و٥ أرقام مرفوضين** (قرار ١ يناير ٢٠٢٧: ٦ أرقام على الأقل)
        assertEquals("٤ أرقام", true, RoleSwitch.pinProblem("4821") != null)
        assertEquals("٥ أرقام", true, RoleSwitch.pinProblem("90210") != null)
        assertNull(RoleSwitch.pinProblem("482190"))
        assertNull(RoleSwitch.pinProblem("902105"))
    }

    @Test
    fun old_four_digit_pin_still_opens_the_device() {
        // قاعدة: الرقم القديم المتسجل على جهاز مندوب ما بيتقفلش بسبب طوله الجديد.
        val salt = RoleSwitch.newSalt()
        val h = RoleSwitch.hash("4821", salt)
        assertTrue("رقم قديم ٤ أرقام لسه بيطابق", RoleSwitch.matches("4821", salt, h))
    }
}
