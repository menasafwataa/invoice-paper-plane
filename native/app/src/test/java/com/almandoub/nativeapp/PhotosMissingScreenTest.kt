package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.io.File

/**
 * **الصور الناقصة على الشاشة** (عيب ٢١): النسخة الاحتياطية فيها **قايمة** الصور بس مش الصور
 * نفسها. قبل كده `Photos.missing()` مكانتش بتتنادى من أي مكان، والمستخدم يستعيد على تليفون
 * تاني ويلاقي مربعات فاضية ومش عارف ليه.
 *
 * التست بيحاكي الحالة بالحرف: صف صورة في القاعدة + الملف ممسوح من القرص، وبعدين:
 * ١. شاشة النسخة الاحتياطية بتقول الكمّ.
 * ٢. شاشة الصور بتقول «الصورة مش على الجهاز» بدل مربع أبيض ساكت.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class PhotosMissingScreenTest {

    // **مكتبة SQLCipher الأصلية مش بتتحمّل على الـJVM** (عيب ١٠١) — من غير السطر ده التست
    // بيموت لما يتشغّل لوحده.
    init { EncryptedDb.forcePlainForTests = true }

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun jpeg(size: Int = 64): ByteArray {
        val b = ByteArray(size)
        b[0] = 0xFF.toByte(); b[1] = 0xD8.toByte(); b[2] = 0xFF.toByte()
        for (i in 3 until size) b[i] = (i % 251).toByte()
        return b
    }

    /** صورة في القاعدة والملف ممسوح — نفس اللي بيحصل بعد استعادة على تليفون جديد. */
    private fun photoRowWithNoFile(): Photos {
        TestState.resetRole(ctx)
        AndroidDb.reset(ctx)
        val store = AndroidDb.get(ctx)
        val photos = Photos(store.sql, File(ctx.filesDir, "photos"))
        photos.ensureTable()
        // `Photos.add` بترجّع (المعرّف, رسالة الخطأ) — مش العكس.
        val (id, error) = photos.add("doc-missing-1", jpeg())
        assertTrue("الصورة ما اتحفظتش في القاعدة: $error", id != null && error == null)
        for (p in photos.list("doc-missing-1")) photos.fileOf(p).delete()
        return photos
    }

    private fun texts(root: View): List<String> {
        val out = ArrayList<String>()
        fun walk(v: View) {
            if (v is TextView) v.text?.toString()?.let { out.add(it) }
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(root)
        return out
    }

    private fun settle(times: Int = 40) {
        repeat(times) {
            try { Thread.sleep(40) } catch (e: InterruptedException) {}
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    @Test
    fun backup_screen_says_how_many_photos_are_missing() {
        val photos = photoRowWithNoFile()
        assertTrue("`Photos.missing` لازم تلاقي الصورة", photos.missing().isNotEmpty())
        val c = Robolectric.buildActivity(BackupActivity::class.java).setup()
        settle()
        val t = texts(c.get().window.decorView)
        assertTrue(
            "شاشة النسخة لازم تقول الكمّ: $t",
            t.any { it.contains("صور ناقصة") && it.contains("1") && it.contains("قايمة الصور بس") },
        )
    }

    @Test
    fun photos_screen_says_the_photo_is_not_on_the_device() {
        photoRowWithNoFile()
        val c = Robolectric.buildActivity(PhotosActivity::class.java, Intent(ctx, PhotosActivity::class.java)
            .putExtra(PhotosActivity.EXTRA_DOC_ID, "doc-missing-1")
            .putExtra(PhotosActivity.EXTRA_TITLE, "صور الفاتورة")).setup()
        settle()
        val t = texts(c.get().window.decorView)
        assertTrue("لازم تقول «الصورة مش على الجهاز»: $t", t.any { it.trim() == "الصورة مش على الجهاز" })
    }
}
