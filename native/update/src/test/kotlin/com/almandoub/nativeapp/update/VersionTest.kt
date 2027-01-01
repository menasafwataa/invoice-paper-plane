package com.almandoub.nativeapp.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VersionTest {

    @Test
    fun readsTheCodeFromRealReleaseTags() {
        // الوسوم اللي على GitHub فعلاً: vc481-release وvc465، والوسم اللي هيبقى للنسخة الـnative.
        assertEquals(481L, VersionRules.codeFrom("vc481-release"))
        assertEquals(465L, VersionRules.codeFrom("vc465"))
        assertEquals(34L, VersionRules.codeFrom("native-vc34"))
        assertEquals(34L, VersionRules.codeFrom("Native VC 34"))
        assertEquals(34L, VersionRules.codeFrom("1.9.465 (vc465)".replace("465", "34")))
        assertEquals(34L, VersionRules.codeFrom("1.5.5 (vc34)"))
    }

    @Test
    fun noCodeWhenTheTextHasNone() {
        assertNull(VersionRules.codeFrom("v1.0.0"))
        assertNull(VersionRules.codeFrom("amazon-vc14-signed".substring(0, 6)))
        assertNull(VersionRules.codeFrom(""))
        assertNull(VersionRules.codeFrom(null))
    }

    @Test
    fun comparesVersionNamesAsNumbersNotText() {
        // المقارنة النصية بتقول إن "1.9" أصغر من "1.10" — الأرقام بتقول العكس.
        assertEquals(1, VersionRules.compareNames("1.10", "1.9"))
        assertEquals(-1, VersionRules.compareNames("1.9.4", "1.9.10"))
        assertEquals(0, VersionRules.compareNames("1.5", "1.5.0"))
        assertEquals(1, VersionRules.compareNames("v2.0", "1.99.99"))
        assertEquals(0, VersionRules.compareNames("مش رقم", "1.0"))
    }

    @Test
    fun newerIsDecidedByTheCodeFirst() {
        val installed = BuildId(33, "1.5.4")
        assertTrue(VersionRules.isNewer(34, "1.0", installed))
        assertFalse(VersionRules.isNewer(33, "9.9.9", installed))
        assertFalse(VersionRules.isNewer(32, "9.9.9", installed))
    }

    @Test
    fun fallsBackToTheNameWhenThereIsNoCode() {
        val installed = BuildId(33, "1.5.4")
        assertTrue(VersionRules.isNewer(null, "1.5.5", installed))
        assertTrue(VersionRules.isNewer(null, "1.10", installed))
        assertFalse(VersionRules.isNewer(null, "1.5.4", installed))
        assertFalse(VersionRules.isNewer(null, "1.5.3", installed))
        // مجهول = مش أحدث: التطبيق ما بيعرضش تحديث مش متأكد منه.
        assertFalse(VersionRules.isNewer(null, null, installed))
        assertFalse(VersionRules.isNewer(null, "", installed))
    }
}
