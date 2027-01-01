package com.almandoub.nativeapp.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class Sha256Test {

    @get:Rule
    val tmp = TemporaryFolder()

    @Test
    fun hashesTheEmptyFileAndKnownBytes() {
        // SHA-256 لصفر بايت — رقم معروف ومش بيتغير.
        assertEquals("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", Sha256.ofFile(tmp.newFile("empty")))
        // "abc"
        val f = tmp.newFile("abc").apply { writeText("abc") }
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", Sha256.ofFile(f))
    }

    @Test
    fun aMissingDigestMeansNoCheckAndABrokenOneIsIgnored() {
        assertTrue(Sha256.matches(null, "abc"))
        assertTrue(Sha256.matches("", "abc"))
        assertTrue(Sha256.matches("ABC", "abc"))
        assertFalse(Sha256.matches("abc", "abd"))
        assertNull(Sha256.normalize("abc"))
        assertNull(Sha256.normalize("z".repeat(64)))
        assertEquals("a".repeat(64), Sha256.normalize("sha256:" + "A".repeat(64)))
    }
}
