package com.almandoub.nativeapp

import org.junit.Assert.assertFalse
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
    fun the_team_feature_is_paid_only_and_opens_nothing_else() {
        // **«الفريق» مدفوعة** (قرار مينا، ١ يناير ٢٠٢٧): كانت مفتوحة بالكامل في النسخة الجديدة.
        assertTrue(
            "غير المدفوع بياخد رسالة النسخة المدفوعة",
            PaidFeatures.blocked(PaidFeature.TEAM, paid = false, roleAllows = true)!!.contains("النسخة المدفوعة"),
        )
        assertNull("المدفوع بيمرّ من غير شرط دور", PaidFeatures.blocked(PaidFeature.TEAM, paid = true, roleAllows = true))
        assertFalse("مالهاش شرط دور — القرار على الدفع لوحده", PaidFeature.TEAM.needsRole)
        assertTrue("مفيش صلاحية مربوطة", PaidFeature.TEAM.permission.isEmpty())
        val grant = PaidEntitlement.grant(PaidFeature.TEAM, Entitlement.Paid("2027-06-30", "ABCDE-FGHIJ", 10))!!
        assertTrue("بيفتح الفريق", grant.covers(PaidFeature.TEAM))
        assertFalse("وما بيفتحش الأرباح", grant.covers(PaidFeature.PROFIT))
        assertFalse("وما بيفتحش Excel", grant.covers(PaidFeature.EXCEL))
    }

    @Test
    fun cheques_need_both_the_permission_and_the_paid_version() {
        // زي البرنامج القديم بالحرف: `useDenied("cheques")` للصلاحية، و`featureUnlocked("cheques")` للدفع.
        assertNull("مدفوع + عنده الصلاحية = بيفتح", PaidFeatures.blocked(PaidFeature.CHEQUES, paid = true, roleAllows = true))
        assertTrue(
            "من غير دفع: رسالة النسخة المدفوعة",
            PaidFeatures.blocked(PaidFeature.CHEQUES, paid = false, roleAllows = true)!!.contains("النسخة المدفوعة"),
        )
        assertTrue(
            "من غير صلاحية: رسالة الدور حتى لو مدفوع",
            PaidFeatures.blocked(PaidFeature.CHEQUES, paid = true, roleAllows = false)!!.contains("دورك"),
        )
        assertTrue("مربوطة بصلاحية «الشيكات»", PaidFeature.CHEQUES.permission == "cheques")
    }

    @Test
    fun a_grant_covers_its_own_feature_only() {
        // **أعمار الديون بتتفحص في الـcore** (`D10`): تصريح Excel ما بيفتحهاش، وتصريحها ما بيفتحش الأرباح.
        val paid = Entitlement.Paid("2027-06-30", "ABCDE-FGHIJ", 10)
        val excel = PaidEntitlement.grant(PaidFeature.EXCEL, paid)!!
        val aging = PaidEntitlement.grant(PaidFeature.AGING, paid)!!
        assertFalse("تصريح Excel ما بيفتحش أعمار الديون", excel.covers(PaidFeature.AGING))
        assertFalse("تصريح أعمار الديون ما بيفتحش الأرباح", aging.covers(PaidFeature.PROFIT))
        assertTrue("تصريح أعمار الديون بيفتح أعمار الديون", aging.covers(PaidFeature.AGING))
        assertNull("ومفيش تصريح من غير دفع", PaidEntitlement.grant(PaidFeature.AGING, Entitlement.Free("مش مفعّلة")))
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
