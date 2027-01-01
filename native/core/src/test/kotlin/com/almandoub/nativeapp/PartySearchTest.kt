package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/** **بحث الحسابات**: رقم مكتوب `010…` بيلاقي المخزّن `+20…`، والاسم بيتطابق مع اختلاف الهمزة. */
class PartySearchTest {

    private fun bench(): BackupStore {
        val file = File.createTempFile("almandoub-search", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return store
    }

    @Test
    fun findsStoredPhoneWhenTypedWithZero() {
        val s = bench()
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "شنودة ادور", phone = "+201012345678"))
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "بيت الرحمة", phone = "+201199999999"))

        val byLocal = s.pagePartiesFiltered(0, 50, BackupStore.PartyFilter(kind = "customer", query = "01012345678"))
        assertEquals("لقاه بالرقم المحلي", 1, byLocal.size)
        assertEquals("شنودة ادور", byLocal.first().name)

        val byIntl = s.pagePartiesFiltered(0, 50, BackupStore.PartyFilter(kind = "customer", query = "201012345678"))
        assertEquals("وبالرقم الدولي", 1, byIntl.size)
    }

    @Test
    fun findsNameWithDifferentAlef() {
        val s = bench()
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "أحمد علي", phone = "+201000000001"))
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "سعيد", phone = "+201000000002"))
        val rows = s.pagePartiesFiltered(0, 50, BackupStore.PartyFilter(kind = "customer", query = "احمد"))
        assertEquals("لقاه بالهمزة المختلفة", 1, rows.size)
        assertEquals("أحمد علي", rows.first().name)
    }
}
