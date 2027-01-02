package com.almandoub.nativeapp

import android.app.AlarmManager
import android.app.Application
import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/**
 * **حلقة المنبّهات**: رسالة ميعادها عدّى كانت بتخلّي الريسيفر يعيد جدولة نفس الرسالة كل ثانية
 * طول ما هي مستنية (بطارية + إشعار بيتعاد). بعد الإصلاح: تنبيه مرة واحدة، والمنبّه اللي بعده
 * بيكون للرسالة اللي بعدها فعلًا.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class MessageAlarmLoopTest {

    // قاعدة عادية في التستات: مكتبة SQLCipher الأصلية مش بتتحمّل على الـJVM.
    init { EncryptedDb.forcePlainForTests = true }

    private val app: Application get() = RuntimeEnvironment.getApplication()
    private val ctx: Context get() = app
    private val alarms: AlarmManager get() = ctx.getSystemService(AlarmManager::class.java)

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun party(s: BackupStore) =
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل الميعاد", phone = "01000000001"))

    private fun nextAlarmAt(): Long? = shadowOf(alarms).peekNextScheduledAlarm()?.triggerAtMs

    @Test
    fun a_due_message_reminds_once_and_the_alarm_does_not_come_back() {
        val s = store()
        s.scheduleMessage(party(s), "01000000001", "تذكير", System.currentTimeMillis() - 60_000)

        // المنبّه بيتسجّل على طول عشان الرسالة اللي ميعادها عدّى تتنبّه مرة واحدة.
        MessageScheduler.reschedule(ctx)
        assertNotNull("منبّه للرسالة اللي ميعادها عدّى", nextAlarmAt())

        MessageAlarmReceiver.deliver(ctx)

        assertNull("مفيش منبّه تاني على نفس الرسالة", nextAlarmAt())
        assertEquals("والرسالة لسه مستنية في الشاشة", 1, s.pendingMessages().size)
    }

    @Test
    fun the_next_future_message_still_gets_its_alarm() {
        val s = store()
        val pid = party(s)
        val now = System.currentTimeMillis()
        s.scheduleMessage(pid, "01000000001", "اللي ميعادها عدّى", now - 60_000)
        val future = now + 3_600_000
        s.scheduleMessage(pid, "01000000001", "اللي جاية", future)

        MessageScheduler.reschedule(ctx)
        MessageAlarmReceiver.deliver(ctx)

        assertEquals("المنبّه كمّل للرسالة الجاية", future, nextAlarmAt())
    }

    @Test
    fun two_due_messages_are_one_alarm_then_nothing() {
        val s = store()
        val pid = party(s)
        val now = System.currentTimeMillis()
        s.scheduleMessage(pid, "01000000001", "أولى", now - 120_000)
        s.scheduleMessage(pid, "01000000001", "تانية", now - 60_000)

        MessageScheduler.reschedule(ctx)
        assertNotNull(nextAlarmAt())

        MessageAlarmReceiver.deliver(ctx)

        assertNull("الاتنين اتنبّه عليهم مرة واحدة", nextAlarmAt())
        assertEquals(2, s.pendingMessages().size)
    }
}
