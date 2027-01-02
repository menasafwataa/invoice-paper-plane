package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **النسخة التلقائية اليومية** (قرار مينا ٢ يناير ٢٠٢٧): مرة في اليوم، آخر ٧ نسخ، ومفيش مساس
 * بأي ملف مش بتاعها.
 */
class AutoBackupTest {

    @Test
    fun a_one_backup_per_day_named_by_the_cairo_day() {
        assertEquals("almandoub-auto-2027-01-02.json.gz", AutoBackup.fileName("2027-01-02"))
        assertEquals("2027-01-02", AutoBackup.dayOf("almandoub-auto-2027-01-02.json.gz"))
        assertNull(AutoBackup.dayOf("almandoub-backup-2027-01-02.json.gz"))
        assertNull(AutoBackup.dayOf("almandoub-auto-2027-1-2.json.gz"))
        assertNull(AutoBackup.dayOf("ملاحظات.txt"))
        assertTrue(AutoBackup.due(null, "2027-01-02"))
        assertTrue(AutoBackup.due("2027-01-01", "2027-01-02"))
        assertFalse("مرتين في نفس اليوم ممنوع", AutoBackup.due("2027-01-02", "2027-01-02"))
    }

    @Test
    fun b_only_the_last_seven_stay() {
        val files = (1..10).map { d -> AutoBackup.fileName("2027-01-" + d.toString().padStart(2, '0')) }
        val gone = AutoBackup.prune(files)
        assertEquals(3, gone.size)
        assertTrue(gone.contains("almandoub-auto-2027-01-01.json.gz"))
        assertTrue(gone.contains("almandoub-auto-2027-01-03.json.gz"))
        assertFalse(gone.contains("almandoub-auto-2027-01-04.json.gz"))
    }

    @Test
    fun c_files_that_are_not_ours_are_never_touched() {
        val files = (1..9).map { d -> AutoBackup.fileName("2027-01-" + d.toString().padStart(2, '0')) } +
            listOf("صور العيلة.jpg", "almandoub-backup-manual.json.gz", "almandoub-auto-x.json.gz")
        val gone = AutoBackup.prune(files)
        assertEquals(2, gone.size)
        assertFalse(gone.any { it == "صور العيلة.jpg" })
        assertFalse(gone.any { it == "almandoub-backup-manual.json.gz" })
        // أقل من الحد: مفيش حاجة تتشال
        assertEquals(emptyList<String>(), AutoBackup.prune(files.take(3)))
    }
}
