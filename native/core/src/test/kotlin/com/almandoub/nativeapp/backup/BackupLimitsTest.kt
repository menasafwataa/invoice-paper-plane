package com.almandoub.nativeapp.backup

import com.almandoub.nativeapp.JsonIn
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.StringReader
import java.util.zip.GZIPOutputStream

/**
 * **سقوف الملفات الجاية من بره**: ملف متداخل بعمق أو مضغوط «قنبلة» لازم يتقطع برسالة، مش يوقف
 * البرنامج بـ`StackOverflowError` أو يفضّي الرام.
 */
class BackupLimitsTest {

    @Test
    fun deep_json_is_refused_instead_of_overflowing_the_stack() {
        val deep = "[".repeat(2000) + "]".repeat(2000)
        val j = JsonIn(StringReader(deep))
        var thrown: Throwable? = null
        try {
            j.beginArray()
            while (j.hasNext()) j.value()
        } catch (e: Throwable) {
            thrown = e
        }
        assertTrue("عمق ٢٠٠٠ لازم يترفض برسالة", thrown is IllegalStateException)
        assertTrue(
            "الرسالة تقول العمق",
            thrown!!.message?.contains("أعمق") == true,
        )
    }

    @Test
    fun normal_depth_still_parses() {
        // نفس عمق ملف النسخة الحقيقي: كائن ← جدول ← صف ← قيمة
        val j = JsonIn(StringReader("""{"t":[{"a":1,"b":"x"}],"_meta":{"manifest":{}}}"""))
        j.beginObject()
        var tables = 0
        while (j.hasNext()) {
            j.nextName()
            if (j.hasNext()) { j.value(); tables++ }
        }
        j.endObject()
        assertTrue(tables >= 2)
    }

    @Test
    fun limited_stream_stops_at_the_cap() {
        val data = ByteArray(4096) { 1 }
        val stream = LimitedInputStream(ByteArrayInputStream(data), 1000, "ملف")
        var thrown: Throwable? = null
        try {
            val buf = ByteArray(4096)
            while (stream.read(buf) >= 0) { /* read */ }
        } catch (e: Throwable) {
            thrown = e
        }
        assertTrue("العدّاد لازم يقطع", thrown is BackupLimits.TooBig)
    }

    @Test
    fun copy_bounded_refuses_a_big_file() {
        val data = ByteArray(10_000) { 7 }
        val out = java.io.ByteArrayOutputStream()
        var thrown: Throwable? = null
        try {
            ByteArrayInputStream(data).copyBounded(out, max = 5000, what = "الملف")
        } catch (e: Throwable) {
            thrown = e
        }
        assertTrue(thrown is BackupLimits.TooBig)
    }

    /** ٢ ميجا JSON متكرر بيتضغط لعدد قليل من الكيلوبايتات — نفس فكرة قنبلة gzip. */
    private fun repetitiveJson(rows: Int): ByteArray {
        val sb = StringBuilder()
        sb.append("{\"invoices\":[")
        for (i in 0 until rows) {
            if (i > 0) sb.append(',')
            sb.append("{\"id\":\"").append(i).append("\",\"note\":\"")
                .append("س".repeat(200)).append("\",\"total\":").append(i).append('}')
        }
        sb.append("]}")
        val out = java.io.ByteArrayOutputStream()
        GZIPOutputStream(out).use { it.write(sb.toString().toByteArray(Charsets.UTF_8)) }
        return out.toByteArray()
    }

    @Test
    fun gzip_bomb_is_stopped_by_the_decompressed_cap() {
        val bomb = repetitiveJson(20_000) // ~٤ ميجا بعد الفك، ~٤٠ كيلو مضغوط
        val plainSize = 4L * 1024 * 1024
        var thrown: Throwable? = null
        try {
            BackupNumbers.fromStream(ByteArrayInputStream(bomb), maxPlainBytes = plainSize / 4)
        } catch (e: Throwable) {
            thrown = e
        }
        assertTrue("قنبلة gzip لازم تتقطع", thrown is BackupLimits.TooBig)
    }

    @Test
    fun a_real_size_file_passes_the_cap() {
        val ok = repetitiveJson(200)
        val numbers = BackupNumbers.fromStream(
            ByteArrayInputStream(ok),
            maxPlainBytes = BackupLimits.MAX_PLAIN_BYTES,
        )
        assertEquals(200, numbers.count("invoices"))
    }
}
