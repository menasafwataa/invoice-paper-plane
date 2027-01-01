package com.almandoub.nativeapp

import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **البوابة**: ميزة مدفوعة ما بتشتغلش لغير المدفوع، وميزة مقفولة لدور ما بتشتغلش حتى لو مدفوع —
 * والسبب اللي بيتقال للمستخدم بيفرّق بين الحالتين.
 */
class PaidFeaturesTest {

    @Test
    fun an_unpaid_user_is_blocked_with_the_paid_message() {
        val reason = PaidFeatures.blocked(PaidFeature.EXCEL, paid = false, roleAllows = true)
        assertTrue("السبب مذكور", reason != null && reason.contains("النسخة المدفوعة"))
        assertTrue("اسم الميزة في الرسالة", reason!!.contains("Excel"))
        assertTrue("زرار الإعدادات هو الحل", PaidFeatures.fixLabel(PaidFeature.EXCEL, false, true) == "الإعدادات")
    }

    @Test
    fun a_paid_user_with_the_permission_passes() {
        assertNull(PaidFeatures.blocked(PaidFeature.EXCEL, paid = true, roleAllows = true))
        assertNull(PaidFeatures.blocked(PaidFeature.PROFIT, paid = true, roleAllows = true))
        assertNull("مفيش زرار إصلاح لما مفيش منع", PaidFeatures.fixLabel(PaidFeature.EXCEL, true, true))
    }

    @Test
    fun a_blocked_role_is_told_it_is_the_role_even_when_paid() {
        val reason = PaidFeatures.blocked(PaidFeature.PROFIT, paid = true, roleAllows = false)
        assertTrue("السبب هو الدور", reason != null && reason.contains("دورك"))
        assertTrue("مش رسالة الدفع", !reason!!.contains("المدفوعة"))
        // الصلاحية الأول: حتى لو مش مدفوع، الرسالة تقول الدور (الدور مش من حقه يشوفها أصلًا)
        assertTrue(PaidFeatures.blocked(PaidFeature.PROFIT, paid = false, roleAllows = false)!!.contains("دورك"))
        assertNull("مالوش زرار إعدادات — الصلاحية عند صاحب الحساب", PaidFeatures.fixLabel(PaidFeature.PROFIT, false, false))
    }

    @Test
    fun every_paid_feature_names_a_real_permission() {
        val keys = PERMISSION_KEYS.map { it.key }.toSet()
        for (f in PaidFeature.values()) {
            if (f.needsRole) {
                assertTrue("صلاحية موجودة: ${f.permission}", f.permission in keys)
            } else {
                assertTrue("مفيش صلاحية لدور: ${f.permission}", f.permission.isEmpty())
            }
            assertTrue("اسم مقروء", f.label.isNotBlank())
        }
    }
}
