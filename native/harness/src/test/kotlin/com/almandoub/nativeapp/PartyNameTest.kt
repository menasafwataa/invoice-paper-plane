package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import java.io.File
import java.sql.DriverManager

/**
 * **اسم الطرف إلزامي** (ob-97): صف بلا اسم = صف أبيض في قايمة العملاء، وكشف حساب بلا اسم،
 * وورق مطبوع بلا اسم عميل. الشاشة كانت بتفحص، والقاعدة لأ — فأي مسار تاني كان بيعدّي.
 */
class PartyNameTest {

    private fun store(): BackupStore {
        val path = "/tmp/party-name-test.db"
        File(path).delete(); File("$path-wal").delete(); File("$path-shm").delete()
        val conn = DriverManager.getConnection("jdbc:sqlite:$path")
        val s = BackupStore(JdbcSql(conn)) { File(path).length() }
        s.createSchema()
        return s
    }

    @Test
    fun a_party_without_a_name_is_refused_by_the_store() {
        val s = store()
        val refused = try {
            s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "   "))
            null
        } catch (e: IllegalArgumentException) {
            e.message
        }
        assertEquals("اكتب اسم الطرف", refused)
        assertEquals("مفيش طرف اتكتب", 0, s.countParties("customer"))
    }

    @Test
    fun a_named_party_still_saves() {
        val s = store()
        val id = s.saveParty(BackupStore.PartyDraft(kind = "customer", name = "طرف تجربة"))
        assertNotNull(id)
        assertEquals(1, s.countParties("customer"))
    }
}
