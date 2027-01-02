package com.almandoub.nativeapp

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **دمج المزامنة** (٢ يناير ٢٠٢٧): الملف المشترك بين جهازين.
 *
 * اللي بيتقاس هنا هو القرار اللي بيحمي بيانات المستخدم:
 * 1. الأحدث بيكسب، والتعادل بيسيب المحلي.
 * 2. صف شركة تانية ما بيتلمسش.
 * 3. **الحسابات المشتقة محلية**: رصيد الطرف وكمية الصنف بيتحسبوا من المستندات على الجهاز، مش
 *    من الملف — صف قديم من جهاز تاني ما يمسحش أرصدة حقيقية.
 */
class SyncMergeTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-sync", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        store.ensureAdditions()
        return store
    }

    @Test
    fun the_newer_row_wins_and_a_tie_keeps_the_local_one() {
        assertTrue("الجاي أحدث", SyncMerge.take(incoming = 200, local = 100))
        assertFalse("الجاي أقدم", SyncMerge.take(incoming = 100, local = 200))
        assertFalse("تعادل ⇒ المحلي", SyncMerge.take(incoming = 150, local = 150))
    }

    @Test
    fun a_row_without_a_stamp_is_the_oldest() {
        val old = JSONObject().put("id", "x").put("created_ms", 0L)
        assertEquals(0L, SyncMerge.stampOf(old))
        val withCreated = JSONObject().put("id", "y").put("created_ms", 500L)
        assertEquals(500L, SyncMerge.stampOf(withCreated))
        val withUpdated = JSONObject().put("id", "z").put("created_ms", 500L).put("updated_ms", 900L)
        assertEquals("الختم الأحدث هو المعتمد", 900L, SyncMerge.stampOf(withUpdated))
    }

    @Test
    fun only_parties_and_products_merge_for_now() {
        assertEquals("parties", SyncMerge.localTable("customers"))
        assertEquals("parties", SyncMerge.localTable("suppliers"))
        assertEquals("products", SyncMerge.localTable("products"))
        assertEquals("الإعدادات والأعضاء مش بتيجي من ملف حد تاني", null, SyncMerge.localTable("settings"))
        assertEquals(null, SyncMerge.localTable("members"))
    }

    @Test
    fun an_older_party_from_another_device_does_not_overwrite_the_local_one() {
        val s = bench()
        val id = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل محلي", phone = "0100"))
        val incoming = JSONObject()
            .put("id", id)
            .put("name", "اسم قديم")
            .put("kind", "customer")
            .put("company_id", "main")
            .put("created_ms", 1L)
            .put("updated_ms", 1L)
        val stats = s.mergeIncoming("customers", listOf(incoming))
        assertEquals("صف قديم ما بيتكتبش", 0, stats.applied)
        assertEquals(1, stats.skipped)
        assertEquals("الاسم المحلي زي ما هو", "عميل محلي", s.partyById(id)?.name)
    }

    @Test
    fun a_newer_party_updates_the_name_but_the_balance_stays_local() {
        val s = bench()
        val id = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "قديم", phone = "0100"))
        val before = s.partyById(id)!!.balance
        val incoming = JSONObject()
            .put("id", id)
            .put("name", "اسم جديد")
            .put("kind", "customer")
            .put("company_id", "main")
            .put("created_ms", 1L)
            .put("updated_ms", System.currentTimeMillis() + 60_000)
            .put("balance", 999_999.0)
        val stats = s.mergeIncoming("customers", listOf(incoming))
        assertEquals("الأحدث اتكتب", 1, stats.applied)
        assertEquals("الاسم اتحدّث", "اسم جديد", s.partyById(id)?.name)
        // **`delta` مش رفاهية**: `assertEquals(double, double)` في JUnit بيرمي
        // «Use assertEquals(expected, actual, delta)» — والمقارنة هنا على فلوس، فالهامش ٠٫٠١.
        assertEquals("والرصيد اتحسب محليًا مش من الملف", before, s.partyById(id)!!.balance, 0.001)
    }

    @Test
    fun a_row_from_another_company_is_left_alone() {
        val s = bench()
        val id = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "عميل"))
        val incoming = JSONObject()
            .put("id", id)
            .put("name", "من شركة تانية")
            .put("kind", "customer")
            .put("company_id", "company-other")
            .put("updated_ms", System.currentTimeMillis() + 60_000)
        val stats = s.mergeIncoming("customers", listOf(incoming))
        assertEquals("مفيش صف اتكتب", 0, stats.applied)
        assertEquals(1, stats.otherCompany)
        assertEquals("والاسم زي ما هو", "عميل", s.partyById(id)?.name)
    }
}
