package com.almandoub.nativeapp

import android.app.AlarmManager
import android.app.Application
import android.content.Context
import android.content.Intent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlarmManager

/**
 * **المنبّهات ما بتعملش شغل تقيل على الخيط الرئيسي**: الريسيفر بيرجع على طول، وفتح القاعدة
 * (٢٠٤ مللي على بيانات مينا الحقيقية) بيمشي على خيط تاني، والمنبّه بيتسجّل بعدها.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class MessageAlarmThreadTest {

    // قاعدة عادية في التستات: مكتبة SQLCipher الأصلية مش بتتحمّل على الـJVM.
    init { EncryptedDb.forcePlainForTests = true }

    private val app: Application get() = RuntimeEnvironment.getApplication()
    private val ctx: Context get() = app
    private val alarms: AlarmManager get() = ctx.getSystemService(AlarmManager::class.java)

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun party(s: BackupStore, name: String = "عميل الميعاد") =
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = name, phone = "01000000001"))

    /** استنى لحد ما الشرط يتحقق: الشغل بقى على خيط تاني. */
    private fun waitUntil(timeoutMs: Long = 5_000, condition: () -> Boolean): Boolean {
        val end = System.currentTimeMillis() + timeoutMs
        while (System.currentTimeMillis() < end) {
            if (condition()) return true
            Thread.sleep(20)
        }
        return condition()
    }

    private fun nextAlarmAt(): Long? = shadowOf(alarms).peekNextScheduledAlarm()?.triggerAtMs

    @Test
    fun the_alarm_receiver_finishes_its_work_after_it_returns() {
        val s = store()
        val at = System.currentTimeMillis() + 3_600_000
        s.scheduleMessage(party(s), "01000000001", "تذكير", at)

        MessageAlarmReceiver().onReceive(ctx, Intent(ctx, MessageAlarmReceiver::class.java))

        assertTrue("المنبّه اتسجّل بعد ما الريسيفر رجع", waitUntil { nextAlarmAt() == at })
    }

    @Test
    fun the_boot_receiver_finishes_its_work_after_it_returns() {
        val s = store()
        val at = System.currentTimeMillis() + 3_600_000
        s.scheduleMessage(party(s), "01000000001", "تذكير", at)

        MessageBootReceiver().onReceive(ctx, Intent(Intent.ACTION_BOOT_COMPLETED))

        assertTrue("الرسالة رجعت مجدولة بعد الريستارت", waitUntil { nextAlarmAt() == at })
    }

    /** نفس الشغل من غير بث (المسار اللي الاختبارات التانية بتستعمله) لسه شغال. */
    @Test
    fun the_work_itself_still_reschedules_and_cancels() {
        val s = store()
        val at = System.currentTimeMillis() + 3_600_000
        val id = s.scheduleMessage(party(s), "01000000001", "تذكير", at)

        MessageAlarmReceiver.deliver(ctx)
        assertEquals(at, nextAlarmAt())

        s.cancelMessage(id)
        MessageBootReceiver.rescheduleNow(ctx)
        assertEquals("الغي الرسالة يعني مفيش منبّه", null, nextAlarmAt())
    }

    @Suppress("UNCHECKED_CAST")
    @Test
    fun the_alarm_receiver_leaves_exactly_one_alarm() {
        val s = store()
        val at = System.currentTimeMillis() + 3_600_000
        s.scheduleMessage(party(s), "01000000001", "تذكير", at)

        MessageAlarmReceiver.deliver(ctx)

        val list = shadowOf(alarms).scheduledAlarms as List<ShadowAlarmManager.ScheduledAlarm>
        assertEquals("منبّه واحد بس", 1, list.size)
        assertEquals(at, list[0].triggerAtMs)
    }
}
