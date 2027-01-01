package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.sql.Connection
import java.sql.DriverManager

/**
 * **الوظائف (roles)** — قرار مينا ١ يناير: الأدوار مش سبعة ثابتين، المالك يضيف مسمّى.
 * ١. الثمانية الأساسية بتتزرع مرة واحدة.
 * ٢. وظيفة جديدة بتبدأ **كله مقفول**، والمفتاح `custom-`.
 * ٣. ممنوع حذف أساسية أو وظيفة عليها أعضاء.
 * ٤. العضو بياخد وظيفة جديدة، والنسخة بترجّعها.
 */
class RolesTest {

    private class Bench(val file: File, val store: BackupStore)

    private fun bench(): Bench {
        val file = File.createTempFile("almandoub-roles", ".db")
        file.delete()
        val conn: Connection = DriverManager.getConnection("jdbc:sqlite:" + file.absolutePath)
        val store = BackupStore(TestSql(conn)) { file.length() }
        store.createSchema()
        store.markSchemaReady()
        return Bench(file, store)
    }

    @Test
    fun builtInRolesAreSeeded() {
        val b = bench()
        val keys = b.store.roles().map { it.key }
        assertEquals(8, keys.size)
        assertTrue(keys.containsAll(listOf("owner", "manager", "supervisor", "rep", "storekeeper", "cashier", "accountant", "auditor")))
        assertTrue(b.store.roles().all { it.builtIn })
        assertEquals("أمين مخزن", b.store.roles().first { it.key == "storekeeper" }.name)
    }

    @Test
    fun customRoleStartsClosedAndAcceptsMembers() {
        val b = bench()
        val (err, key) = b.store.addRole(Role.OWNER, "كاشير فرع", mapOf("customers" to true))
        assertNull(err)
        assertNotNull(key)
        assertTrue("المفتاح custom-", key!!.startsWith("custom-"))

        val role = b.store.roles().first { it.key == key }
        assertEquals("كاشير فرع", role.name)
        assertEquals(false, role.builtIn)

        // المفتوح اللي في الـmap بس؛ الباقي مقفول حتى لو الدور الأساسي بيفتحه
        val rows = b.store.permissionRows()
        assertEquals(true, rows.roles["$key:customers"])
        assertEquals(false, rows.roles["$key:profits"])
        assertEquals(false, rows.roles["$key:reports"])

        b.store.saveMember("هاني", "0100", Role.REP, id = "m1")
        assertNull(b.store.setMemberRoleKey(Role.OWNER, "m1", key))
        assertEquals("كاشير فرع", b.store.members().first { it.id == "m1" }.roleName)

        // عليها عضو → ما تتمسحش
        assertNotNull(b.store.removeRole(Role.OWNER, key))
        // أساسية → ما تتمسحش
        assertNotNull(b.store.removeRole(Role.OWNER, "rep"))
    }

    @Test
    fun roleComesBackFromTheBackup() {
        val a = bench()
        val (_, key) = a.store.addRole(Role.OWNER, "مسؤول مخزن فرع", mapOf("stock" to true))
        a.store.saveMember("هاني", "0100", Role.REP, id = "m1")
        a.store.setMemberRoleKey(Role.OWNER, "m1", key!!)

        val out = ByteArrayOutputStream()
        a.store.exportBackup(out)

        val b = bench()
        b.store.importBackup(ByteArrayInputStream(out.toByteArray()))

        assertEquals("الوظيفة رجعت", "مسؤول مخزن فرع", b.store.roles().firstOrNull { it.key == key }?.name)
        assertEquals("العضو على الوظيفة", key, b.store.members().first { it.id == "m1" }.roleKey)
        assertEquals(true, b.store.permissionRows().roles["$key:stock"])
    }
}
