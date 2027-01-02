package com.almandoub.nativeapp

import android.Manifest
import android.app.Application
import android.app.NotificationManager
import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * **بوابة إذن الإشعارات**: من غير إذن، الإشعار مش بيتكتب أصلًا (بدل ما يتكتب ويفوت في السكوت)،
 * والرسالة بتفضل مستنية في الشاشة.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class MessageNotificationGateTest {

    // قاعدة عادية في التستات: مكتبة SQLCipher الأصلية مش بتتحمّل على الـJVM.
    init { EncryptedDb.forcePlainForTests = true }

    private val app: Application get() = RuntimeEnvironment.getApplication()
    private val ctx: Context get() = app
    private val notifications: NotificationManager get() = ctx.getSystemService(NotificationManager::class.java)

    @Test
    fun without_permission_nothing_is_posted() {
        assertFalse("من غير إذن", MessageScheduler.canNotify(ctx))
        assertFalse("الإشعار ما اتبعتش", MessageScheduler.notifyDue(ctx, 2))
        assertEquals("مفيش إشعار متسجّل", 0, shadowOf(notifications).size())
    }

    @Test
    fun with_permission_the_notification_shows() {
        shadowOf(app).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        assertTrue("الإذن متاخد", MessageScheduler.canNotify(ctx))
        assertTrue("الإشعار خرج", MessageScheduler.notifyDue(ctx, 1))
        assertEquals(1, shadowOf(notifications).size())
    }

    @Test
    fun a_due_message_stays_pending_when_the_notification_is_blocked() {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        val pid = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل", phone = "01000000001"))
        s.scheduleMessage(pid, "01000000001", "تذكير", System.currentTimeMillis() - 60_000)

        MessageAlarmReceiver.deliver(ctx)

        assertEquals("الرسالة لسه مستنية", 1, s.pendingMessages().size)
        assertEquals("ومفيش إشعار", 0, shadowOf(notifications).size())
    }
}
