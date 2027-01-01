package com.almandoub.nativeapp.backup

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

/**
 * **نسخة الأمان اللي بترجع بيها**: بتفضل على الجهاز بعد الاستعادة، وآخر ٣ بس بتتساب.
 *
 * العيب اللي التست ده بيحرسه: النسخة كانت بتتمسح بعد استعادة «ناجحة»، فلو رقم غلط اتكشف
 * بعد يوم مفيش حاجة يترجع ليها. وكمان الملف الناقص على الوجهة (Drive مثلًا) كان بيفضل بنفس
 * اسم النسخة الصح.
 */
class SafetyCopyTest {

    private val dir: File = Files.createTempDirectory("safety-test").toFile()

    @After
    fun cleanUp() {
        dir.deleteRecursively()
    }

    private fun safety(name: String, modified: Long): File {
        val f = File(dir, BackupRestore.SAFETY_PREFIX + name + ".json.gz")
        f.writeBytes(ByteArray(8) { it.toByte() })
        f.setLastModified(modified)
        return f
    }

    @Test
    fun keeps_the_newest_three_copies_and_deletes_the_older_ones() {
        val oldest = safety("1000", 1_000L)
        val older = safety("2000", 2_000L)
        val newer = safety("3000", 3_000L)
        val newest = safety("4000", 4_000L)

        val kept = BackupRestore.pruneSafetyCopies(dir)

        assertEquals("٣ نسخ بتتساب", 3, kept.size)
        assertEquals("الأحدث الأول", newest.name, kept.first().name)
        assertTrue("النسخة اللي قبلها", kept.contains(newer))
        assertTrue("واللي قبلها", kept.contains(older))
        assertFalse("الأقدم اتشال", oldest.exists())
    }

    @Test
    fun a_fresh_restore_keeps_the_copy_it_just_took() {
        // الاستعادة الجديدة بتعمل ملف بتاريخ النهاردة — لازم يفضل هو كمان بعد التنضيف.
        val fresh = safety("now", System.currentTimeMillis())
        repeat(5) { i -> safety("old-$i", 1_000L + i) }

        BackupRestore.pruneSafetyCopies(dir)

        assertTrue("نسخة الاستعادة الأخيرة فضلت", fresh.exists())
    }

    @Test
    fun it_leaves_files_that_are_not_safety_copies_alone() {
        val other = File(dir, "almandoub-verify-123.json.gz")
        other.writeBytes(ByteArray(4))
        safety("1000", 1_000L)

        BackupRestore.pruneSafetyCopies(dir)

        assertTrue("ملفات الشغل التانية ما بتتمسحش", other.exists())
    }

    @Test
    fun nothing_to_prune_is_not_an_error() {
        assertTrue(BackupRestore.pruneSafetyCopies(File(dir, "مش-موجود")).isEmpty())
    }

    @Test
    fun the_destination_counts_as_written_only_when_every_byte_landed() {
        assertTrue("الملف وصل كامل", BackupRestore.destinationComplete(1024L, 1024L))
        assertFalse("الملف اتقطع", BackupRestore.destinationComplete(1024L, 1000L))
        assertFalse("ملف فاضي مش نسخة", BackupRestore.destinationComplete(0L, 0L))
    }
}
