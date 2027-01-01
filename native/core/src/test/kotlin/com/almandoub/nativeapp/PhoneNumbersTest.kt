package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Test

class PhoneNumbersTest {
    @Test
    fun removes_spaces_dashes_and_parentheses() {
        assertEquals("+201012345678", PhoneNumbers.normalize(" (010) 1234-5678 "))
    }

    @Test
    fun maps_arabic_digits_and_keeps_plus_twenty_style() {
        assertEquals("+201012345678", PhoneNumbers.normalize("+٢٠١٠ ١٢٣٤-٥٦٧٨"))
    }

    @Test
    fun converts_arabic_local_egyptian_mobile_to_plus_twenty() {
        assertEquals("+201012345678", PhoneNumbers.normalize("٠١٠١٢٣٤٥٦٧٨"))
    }

    @Test
    fun converts_an_egyptian_landline_to_plus_twenty() {
        assertEquals("+20212345678", PhoneNumbers.normalize("02 1234-5678"))
    }

    @Test
    fun does_not_convert_a_short_number_to_a_country_number() {
        assertEquals("010", PhoneNumbers.normalize("010"))
    }

    @Test
    fun keeps_letters_instead_of_silently_dropping_extension_text() {
        assertEquals("010AB12345678", PhoneNumbers.normalize("010-AB 1234-5678"))
    }
}
