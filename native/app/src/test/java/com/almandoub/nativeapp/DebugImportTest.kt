package com.almandoub.nativeapp

import android.content.Context
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class DebugImportTest {
    init { EncryptedDb.forcePlainForTests = true }
    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    @Test
    fun diag() {
        AndroidDb.reset(ctx)
        val live = ctx.getDatabasePath("almandoub-native.db")
        println("BEFORE exists=" + live.exists())
        val stats = AndroidDb.importHafezStaged(ctx, RealData.require("/downloads/hafez.db"))
        println("STATS " + stats)
        println("AFTER exists=" + live.exists() + " size=" + live.length())
        val raw = android.database.sqlite.SQLiteDatabase.openDatabase(live.path, null, android.database.sqlite.SQLiteDatabase.OPEN_READONLY)
        raw.rawQuery("PRAGMA user_version", null).use { c -> c.moveToFirst(); println("UV=" + c.getInt(0)) }
        raw.rawQuery("SELECT COUNT(*) FROM invoices", null).use { c -> c.moveToFirst(); println("RAW invoices=" + c.getLong(0)) }
        raw.rawQuery("SELECT COUNT(*) FROM parties", null).use { c -> c.moveToFirst(); println("RAW parties=" + c.getLong(0)) }
        raw.close()
        val store = AndroidDb.get(ctx)
        println("STORE invoices=" + store.countInvoices())
        val again = android.database.sqlite.SQLiteDatabase.openDatabase(live.path, null, android.database.sqlite.SQLiteDatabase.OPEN_READONLY)
        again.rawQuery("SELECT COUNT(*) FROM invoices", null).use { c -> c.moveToFirst(); println("RAW2 invoices=" + c.getLong(0)) }
        again.close()
    }
}
