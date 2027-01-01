package com.almandoub.nativeapp

import android.content.Context
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.io.FileInputStream

/** **قايمة السندات على ملفه الحقيقي**: العدد، والبحث، والترتيب من الأحدث. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class VouchersListTest {

    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        FileInputStream(RealData.require("/downloads/sales-backup-2026-12-28T17-28-39.json-101d5eb6-5b0f8dcc.gz")).use { s.importBackup(it) }
        return s
    }

    @Test
    fun the_list_shows_every_voucher_newest_first() {
        val s = store()
        assertEquals(3924, s.countVouchers())
        val page = s.vouchersPage(0, 50)
        assertEquals(50, page.size)
        // الأحدث الأول: الأيام تنازلي
        val days = page.map { it.day }
        assertEquals(days.sortedDescending(), days)
        // ومفيش سند بلا مبلغ
        assertTrue(page.all { it.amount != 0.0 })
    }

    @Test
    fun search_finds_a_voucher_by_its_number() {
        val s = store()
        val first = s.vouchersPage(0, 1).first()
        val found = s.vouchersPage(0, 20, first.number)
        assertTrue("البحث برقم السند لازم يلاقيه", found.any { it.id == first.id })
    }
}
