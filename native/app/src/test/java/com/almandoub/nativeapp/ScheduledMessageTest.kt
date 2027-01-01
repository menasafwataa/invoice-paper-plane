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
 * **رسائل واتساب مجدولة**: نص جاهز لطرف في وقته، والبرنامج بيفضل ينبّه عليه لحد ما يتفتح.
 * الرسالة اللي ميعادها جه بتظهر، واللي لسه بتستنى ما بتظهرش، والمقفولة ما بترجعش.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ScheduledMessageTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun party(s: BackupStore, name: String) =
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = name, phone = "01000000001"))

    @Test
    fun a_message_waits_until_its_time_then_shows_up() {
        val s = store()
        val pid = party(s, "عميل الميعاد")
        val now = System.currentTimeMillis()
        val id = s.scheduleMessage(pid, "01000000001", "عليك ١٢٠ جنيه", now + 3_600_000)

        assertEquals("لسه ميعادهاش", 0, s.dueMessages(now).size)
        assertEquals(1, s.pendingMessages().size)
        assertEquals("بتظهر في وقتها", 1, s.dueMessages(now + 3_600_001).size)
        assertEquals(id, s.dueMessages(now + 3_600_001)[0].id)
        assertEquals("عميل الميعاد", s.dueMessages(now + 3_600_001)[0].partyName)
        assertEquals(now + 3_600_000, s.nextMessageDueMs())
    }

    @Test
    fun opening_the_message_stops_the_reminder() {
        val s = store()
        val pid = party(s, "عميل اتكلم")
        val now = System.currentTimeMillis()
        val id = s.scheduleMessage(pid, "01000000001", "تذكير", now - 1000)
        assertEquals(1, s.dueMessages(now).size)
        s.markMessageOpened(id, now)
        assertEquals("ما بترجعش تاني", 0, s.dueMessages(now).size)
        assertEquals(0, s.pendingMessages().size)
        assertNull("مفيش ميعاد مستني", s.nextMessageDueMs())
    }

    @Test
    fun canceling_keeps_the_row_but_never_reminds() {
        val s = store()
        val pid = party(s, "عميل ملغي")
        val id = s.scheduleMessage(pid, "01000000001", "تذكير", System.currentTimeMillis() - 5)
        assertTrue(s.cancelMessage(id))
        assertEquals(0, s.dueMessages().size)
        assertEquals("الرسالة لسه في السجل", 1, s.allMessages().size)
        assertEquals("canceled", s.allMessages()[0].status)
    }

    @Test
    fun a_message_needs_a_number_and_text() {
        val s = store()
        var refused = false
        try {
            s.scheduleMessage(null, "  ", "نص", System.currentTimeMillis())
        } catch (e: IllegalArgumentException) {
            refused = true
        }
        assertTrue("رسالة من غير رقم بتترفض", refused)
        refused = false
        try {
            s.scheduleMessage(null, "01000000001", " ", System.currentTimeMillis())
        } catch (e: IllegalArgumentException) {
            refused = true
        }
        assertTrue("رسالة من غير نص بتترفض", refused)
    }

    @Test
    fun scheduling_writes_a_log_row_for_the_party() {
        val s = store()
        val pid = party(s, "عميل السجل")
        val id = s.scheduleMessage(pid, "01000000001", "تذكير", System.currentTimeMillis())
        val log = s.logFor(id)
        assertTrue("الجدولة مسجّلة", log.any { it.action == "جدولة" })
    }
}
