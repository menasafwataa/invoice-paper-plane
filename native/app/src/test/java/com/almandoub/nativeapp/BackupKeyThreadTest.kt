package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **كلمة سر النسخة الاحتياطية بره الـmain thread** (١ يناير ٢٠٢٧).
 *
 * الشاشة بتقرا الكلمة أول ما تفتح، والاستعادة كمان. لو قراءة الـKeystore حصلت على الخيط الرئيسي
 * التليفون الضعيف بيعلّق قبل ما الشاشة ترسم — نفس اللي اتصلح في `EncryptedDb` و`LicenseStore`.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class BackupKeyThreadTest {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun the_backup_password_is_read_off_the_main_thread() {
        BackupPasswordStore.lastKeyThread = null
        BackupPasswordStore.saved(ctx)
        assertEquals("almandoub-backup-key", BackupPasswordStore.lastKeyThread)
    }

    @Test
    fun the_backup_password_is_written_off_the_main_thread_and_reads_back() {
        BackupPasswordStore.lastKeyThread = null
        assertTrue("الحفظ لازم ينجح", BackupPasswordStore.save(ctx, "mandoub-2027"))
        assertEquals("almandoub-backup-key", BackupPasswordStore.lastKeyThread)
        assertEquals("mandoub-2027", BackupPasswordStore.saved(ctx))
    }

    @Test
    fun clearing_removes_the_saved_password() {
        BackupPasswordStore.save(ctx, "mandoub-2027")
        BackupPasswordStore.clear(ctx)
        assertNull("بعد المسح مفيش كلمة محفوظة", BackupPasswordStore.saved(ctx))
    }
}
