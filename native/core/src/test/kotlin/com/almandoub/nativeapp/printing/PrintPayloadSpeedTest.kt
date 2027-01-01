package com.almandoub.nativeapp.printing

import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **مفتاح السرعة لازم يبقى له أثر**.
 *
 * ESC/POS مالوش أمر سرعة قياسي، وبراذر مابيبعتش حاجة — الاختيار في شاشة الطباعة كان بيتحفظ في
 * البروفايل وما بيوصلش للطابعة خالص. الشاشة بتشيله للغتين دول، والاختبار ده بيقفل القاعدة:
 * كل لغة بتقول «السرعة بتفرق عندي» لازم يكون عندها أمر فعلي في البايتات.
 */
class PrintPayloadSpeedTest {

    @Test
    fun esc_pos_and_brother_do_not_take_a_speed_command() {
        assertFalse(PrintPayload.honoursSpeed(PrinterLanguage.ESC_POS))
        assertFalse(PrintPayload.honoursSpeed(PrinterLanguage.BROTHER))
        assertTrue(PrintPayload.honoursSpeed(PrinterLanguage.STAR))
        assertTrue(PrintPayload.honoursSpeed(PrinterLanguage.ZPL))
        assertTrue(PrintPayload.honoursSpeed(PrinterLanguage.CPCL))
    }

    @Test
    fun density_follows_the_languages_that_have_the_command() {
        assertTrue(PrintPayload.honoursDensity(PrinterLanguage.ESC_POS))
        assertTrue(PrintPayload.honoursDensity(PrinterLanguage.ZPL))
        assertTrue(PrintPayload.honoursDensity(PrinterLanguage.CPCL))
        assertFalse(PrintPayload.honoursDensity(PrinterLanguage.STAR))
        assertFalse(PrintPayload.honoursDensity(PrinterLanguage.BROTHER))
    }

    /** اللي بيقول «آه» عنده أمر فعلي، واللي بيقول «لأ» ما عندهوش. */
    @Test
    fun every_language_that_honours_the_speed_sends_a_real_command() {
        assertNotNull(Star.qualityFor(PrintSpeed.FAST))
        assertNotNull(Zpl.speedIps(PrintSpeed.FAST))
        assertNotNull(Cpcl.speedLevel(PrintSpeed.FAST))

        // ESC/POS: مفيش أمر سرعة في البايتات — التسخين بس (وهو للكثافة).
        assertNotNull(EscPos.heatingFor(PrintDensity.DARK))
        assertTrue("ESC/POS ما بيبعتش أمر سرعة", EscPos.heatingFor(PrintDensity.DEFAULT) == null)
    }
}
