package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * **صفّين متطابقين في نفس الملف = صف واحد** (١ يناير ٢٠٢٧).
 *
 * العيب اللي بيغطيه التست: `runImport` بيبني خرائط المطابقة من القاعدة قبل اللوب وما بيحدّثهاش
 * جوّاه، فالصف التاني ما بيشوفش الأول وبيعمل صنف/عميل تاني. التست بيشغّل نفس منطق اللوب على
 * [SheetDedupe]، وفيه حالة بتوثّق السلوك القديم (من غير تسجيل) عشان الفرق يبقى مقروء.
 */
class SheetDedupeTest {

    /** استيراد أصناف: بيرجّع الأصناف اللي اتعملت فعلًا. */
    private fun importItems(rows: List<Triple<String?, String?, String>>, dedupe: SheetDedupe?): List<String> {
        val created = ArrayList<String>()
        for ((code, barcode, name) in rows) {
            val key = dedupe?.itemKey(code, barcode, name)
            if (dedupe != null && dedupe.find(key) != null) continue
            val id = "p" + (created.size + 1)
            created.add(id)
            dedupe?.remember(key, id)
        }
        return created
    }

    /** استيراد عملاء بنفس الفكرة. */
    private fun importParties(rows: List<Pair<String?, String>>, dedupe: SheetDedupe): List<String> {
        val created = ArrayList<String>()
        for ((phone, name) in rows) {
            val key = dedupe.partyKey(phone, name)
            if (dedupe.find(key) != null) continue
            val id = "c" + (created.size + 1)
            created.add(id)
            dedupe.remember(key, id)
        }
        return created
    }

    @Test
    fun two_identical_items_in_one_file_make_one_item() {
        val made = importItems(
            listOf(
                Triple("A1", null, "شاي العروسة"),
                Triple("A1", null, "شاي العروسة"),
            ),
            SheetDedupe(),
        )
        assertEquals(1, made.size)
    }

    @Test
    fun same_item_name_twice_without_code_makes_one_item() {
        val made = importItems(
            listOf(
                Triple(null, null, "سكر"),
                Triple(null, null, "سكر"),
            ),
            SheetDedupe(),
        )
        assertEquals(1, made.size)
    }

    @Test
    fun same_barcode_twice_makes_one_item() {
        val made = importItems(
            listOf(
                Triple(null, "6221031", "لبن"),
                Triple(null, "6221031", "لبن جه غير كده"),
            ),
            SheetDedupe(),
        )
        assertEquals(1, made.size)
    }

    @Test
    fun different_items_still_both_created() {
        val made = importItems(
            listOf(
                Triple("A1", null, "شاي"),
                Triple("A2", null, "قهوة"),
            ),
            SheetDedupe(),
        )
        assertEquals(2, made.size)
    }

    @Test
    fun two_identical_parties_make_one_party() {
        val made = importParties(
            listOf("01000000001" to "أحمد", "01000000001" to "أحمد"),
            SheetDedupe(),
        )
        assertEquals(1, made.size)
    }

    @Test
    fun same_party_name_without_phone_makes_one_party() {
        val made = importParties(listOf(null to "بقالة النور", null to "بقالة النور"), SheetDedupe())
        assertEquals(1, made.size)
    }

    @Test
    fun same_name_with_different_phones_are_two_parties() {
        val made = importParties(listOf("01000000001" to "محمد", "01000000002" to "محمد"), SheetDedupe())
        assertEquals(2, made.size)
    }

    @Test
    fun old_behaviour_without_remembering_makes_two_items() {
        // **السلوك القديم**: الخرائط بتتبني قبل اللوب وما بتتحدّثش ⇒ صنفين لنفس البند.
        val made = importItems(
            listOf(
                Triple("A1", null, "شاي العروسة"),
                Triple("A1", null, "شاي العروسة"),
            ),
            null,
        )
        assertEquals(2, made.size)
    }

    @Test
    fun find_is_null_for_unknown_key() {
        assertNull(SheetDedupe().find("c:zzz"))
    }
}
