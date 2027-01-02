package com.almandoub.nativeapp

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Before
import org.junit.Test
import java.util.TimeZone

/**
 * **كل تاريخ مكتوب للمستخدم بيوم القاهرة** (٢ يناير ٢٠٢٧ · ob-112).
 *
 * التست بيغيّر منطقة الجهاز نفسها لمنطقة بعيدة (UTC+14) — لو الكود بياخد منطقة الجهاز،
 * الأرقام بتطلع مختلفة بالساعات واليوم نفسه بيتغيّر. اللي بيتقاس: الاسم والسطر ما بيتغيّروش.
 */
class CairoTimeTest {

    private lateinit var before: TimeZone

    @Before
    fun farAwayDevice() {
        before = TimeZone.getDefault()
        TimeZone.setDefault(TimeZone.getTimeZone("Pacific/Kiritimati")) // UTC+14
    }

    @After
    fun restore() {
        TimeZone.setDefault(before)
    }

    /** ٢٠٢٧-٠١-٠١ ٢٢:٣٠ UTC = ٢ يناير ٠٠:٣٠ في القاهرة = ٢ يناير ١٢:٣٠ في UTC+14. */
    private val ms = 1_798_842_600_000L // 2027-01-01T22:30:00Z

    @Test
    fun backup_file_name_is_the_cairo_day() {
        val name = CairoTime.fileNameStamp(ms)
        assertEquals("اسم النسخة بيوم القاهرة", "2027-01-02T00-30-00", name)
        // ونفس اللحظة على جهاز في UTC+14 كانت هتطلع ٢٠٢٧-٠١-٠٢T12-30-00 — ساعات مختلفة.
        assertEquals("ساعة اليوم ما بتتغيّرش بمنطقة الجهاز", "2027-01-02T00-30-00", CairoTime.fileNameStamp(ms))
    }

    @Test
    fun photo_time_and_log_line_are_the_cairo_day() {
        val log = CairoTime.logStamp(ms)
        assertEquals("سطر السجل بيوم القاهرة", "2027-01-02 00:30:00", log)
        assertEquals("سطر السجل من نص ISO", "2027-01-02 00:30:00", CairoTime.logStampOf("2027-01-01T22:30:00Z"))
        // الصورة: النهاردة ٢ يناير في القاهرة — مش ٢ يناير ١٢:٣٠ ولا ١ يناير.
        val shown = CairoTime.shown(ms)
        // الشاشة بتعرض الأرقام العربية-الهندية بنفس اللغة من الأول (مش تغيير من ob-112) —
        // اللي بيتغيّر هنا المنطقة بس: ٢ يناير ٠٠:٣٠ مش ٢ يناير ١٢:٣٠ ولا ١ يناير.
        assertEquals("وقت الصورة بيوم القاهرة", "٢ يناير ٢٠٢٧ · ٠٠:٣٠", shown)
    }

    @Test
    fun a_bad_iso_string_comes_back_as_is() {
        assertEquals("نص مش ISO ما يتكسرش", "مش تاريخ", CairoTime.logStampOf("مش تاريخ"))
    }
}
