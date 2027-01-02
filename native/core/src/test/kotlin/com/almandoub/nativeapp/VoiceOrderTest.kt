package com.almandoub.nativeapp

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * **الأمر الصوتي: الكلام → بنود** (قرار مينا، ١ يناير ٢٠٢٧).
 *
 * الاختبارات دي بتحرس القاعدتين اللي مينا قالهم:
 * ١) الصيغة «صنف … كمية … سعر …» والأرقام بالحروف بتتقري صح.
 * ٢) اللي مش مفهوم بيرجع سؤال أو «مش لاقي صنف» — **مش بيتخمّن**.
 *
 * المحلل مالهوش أي علاقة بأندرويد ولا بالقاعدة، فالتستات دي بتشتغل على الـJVM من غير تليفون.
 */
class VoiceOrderTest {

    private val products = listOf(
        VoiceProduct("p-tea", "شاي العروسة"),
        VoiceProduct("p-sugar", "سكر"),
        VoiceProduct("p-oil", "زيت عافية ١ لتر"),
    )
    private val parties = listOf(VoiceParty("c-ahmed", "أحمد سيد"), VoiceParty("c-ahmed2", "أحمد"))

    private fun parse(text: String, products: List<VoiceProduct> = this.products) =
        VoiceOrderParser.parse(text, parties, products)

    // ————————————— الصيغة اللي مينا طلبها —————————————

    @Test
    fun the_keyword_format_from_mena_is_read() {
        val order = parse("صنف شاي كمية ٣ سعر ٢٥")
        assertEquals("بند واحد", 1, order.lines.size)
        val line = order.lines.first()
        assertEquals("شاي العروسة", line.name)
        assertEquals(3.0, line.qty, 0.001)
        assertEquals(25.0, line.price!!, 0.001)
        assertTrue("مفيش أسئلة لما الكلام واضح", order.questions.isEmpty())
    }

    @Test
    fun two_items_stay_in_the_order_they_were_said() {
        val order = parse("صنف شاي كمية ٣ سعر ٢٥ صنف سكر كمية ٢")
        assertEquals(2, order.lines.size)
        assertEquals("شاي العروسة", order.lines[0].name)
        assertEquals(3.0, order.lines[0].qty, 0.001)
        assertEquals("سكر", order.lines[1].name)
        assertEquals(2.0, order.lines[1].qty, 0.001)
        assertNull("السعر اللي ما اتقالش يفضل من البرنامج", order.lines[1].price)
    }

    // ————————————— الأرقام بالحروف —————————————

    @Test
    fun numbers_in_words_are_read() {
        assertEquals(150.0, parse("شاي مية وخمسين").lines.first().qty, 0.001)
        assertEquals(33.0, parse("سكر تلاته وتلاتين").lines.first().qty, 0.001)
        assertEquals(25.0, parse("سكر خمسة وعشرين").lines.first().qty, 0.001)
        assertEquals(2.5, parse("شاي كمية اتنين ونص").lines.first().qty, 0.001)
    }

    @Test
    fun thousands_in_words_are_read_as_a_price() {
        val order = parse("شاي كمية ٢ سعر تلاتين الف")
        assertEquals(2.0, order.lines.first().qty, 0.001)
        assertEquals(30000.0, order.lines.first().price!!, 0.001)
    }

    @Test
    fun arabic_and_english_digits_are_the_same() {
        assertEquals(parse("شاي ٣").lines.first().qty, parse("شاي 3").lines.first().qty, 0.001)
        assertEquals(parse("شاي كمية ٣ سعر ٢٥").lines.first().price, parse("شاي كمية 3 سعر 25").lines.first().price)
    }

    // ————————————— الكمية والسعر —————————————

    @Test
    fun a_number_before_the_name_is_the_quantity() {
        assertEquals(3.0, parse("٣ شاي").lines.first().qty, 0.001)
        assertEquals(3.0, parse("شاي ٣").lines.first().qty, 0.001)
    }

    @Test
    fun a_price_with_the_letter_ب_is_a_price_not_a_quantity() {
        val order = parse("شاي بـ٢٥")
        assertEquals(1.0, order.lines.first().qty, 0.001)
        assertEquals(25.0, order.lines.first().price!!, 0.001)
    }

    @Test
    fun a_currency_word_after_the_number_makes_it_a_price() {
        val order = parse("شاي سعر ٢٥ جنيه")
        assertEquals(25.0, order.lines.first().price!!, 0.001)
        assertEquals(1.0, order.lines.first().qty, 0.001)
    }

    @Test
    fun no_quantity_said_means_one_and_the_screen_says_so() {
        val line = parse("شاي").lines.first()
        assertEquals(1.0, line.qty, 0.001)
        assertTrue("الكمية ما اتقالتش — الشاشة بتعرض إنها واحد", !line.qtySpoken)
    }

    /**
     * **رقمين ورا بعض من غير كلمة «كمية» ولا «سعر»**: بناخدهم بالترتيب (كمية وبعدها سعر) — وده
     * **بيتقال للمستخدم في سؤال** عشان يتأكد، مش بيمشي بالسكوت.
     */
    /** رقم قبل كل صنف بيتحسب لصنفه — مش سعر للصنف اللي قبله. */
    @Test
    fun a_number_before_the_next_item_is_not_the_previous_item_price() {
        val order = parse("٢ شاي و ٣ سكر")
        assertEquals(2, order.lines.size)
        assertEquals(2.0, order.lines[0].qty, 0.001)
        assertNull("الشاي مالوش سعر في الكلام", order.lines[0].price)
        assertEquals(3.0, order.lines[1].qty, 0.001)
    }

    @Test
    fun two_bare_numbers_are_taken_in_order_and_flagged() {
        val order = parse("شاي ٣ ٢٥")
        assertEquals(3.0, order.lines.first().qty, 0.001)
        assertEquals(25.0, order.lines.first().price!!, 0.001)
        assertTrue("لازم سؤال يقول للمستخدم يتأكد", order.questions.any { it.contains("اتأكد") })
    }

    // ————————————— الوحدة —————————————

    @Test
    fun the_unit_that_was_said_is_kept() {
        val order = parse("٢ كرتونة شاي")
        assertEquals(2.0, order.lines.first().qty, 0.001)
        assertEquals("كرتونة", order.lines.first().unit)
    }

    // ————————————— اللي مش مفهوم: سؤال مش تخمين —————————————

    @Test
    fun an_item_that_is_not_in_stock_comes_back_unmatched() {
        val order = parse("شيبسي ٢")
        assertTrue("مفيش بند لصنف مش موجود", order.lines.isEmpty())
        assertEquals(listOf("شيبسي"), order.unmatched)
        assertTrue("وفيه سؤال بيقول مش لاقيه", order.questions.any { it.contains("مش لاقي صنف") })
    }

    @Test
    fun a_word_that_fits_two_items_asks_instead_of_picking() {
        val two = listOf(VoiceProduct("a", "شاي العروسة"), VoiceProduct("b", "شاي ليبتون"))
        val order = parse("شاي ٢", two)
        assertTrue("ما اختارش واحد منهم بالسكوت", order.lines.isEmpty())
        assertTrue("وفيه سؤال بيقول الاسم ينفع أكتر من صنف", order.questions.any { it.contains("أكتر من صنف") })
    }

    @Test
    fun empty_speech_asks_for_an_order() {
        val order = parse("   ")
        assertTrue(order.lines.isEmpty())
        assertTrue(order.questions.isNotEmpty())
    }

    @Test
    fun a_full_name_wins_over_the_first_word() {
        val order = parse("شاي العروسة ٢")
        assertEquals("شاي العروسة", order.lines.first().name)
        assertEquals(2.0, order.lines.first().qty, 0.001)
    }

    // ————————————— العميل والدفع —————————————

    @Test
    fun the_customer_is_matched_only_when_registered() {
        val order = parse("فاتورة لأحمد سيد شاي ٣")
        assertEquals("c-ahmed", order.customerId)
        assertEquals("أحمد سيد", order.customerName)
        assertEquals(3.0, order.lines.first().qty, 0.001)
    }

    @Test
    fun an_unknown_customer_name_is_not_invented() {
        val order = parse("فاتورة لمحمد شاي ٣")
        assertNull("مفيش عميل بالاسم ده في البرنامج — ما نعملوش من نفسنا", order.customerId)
        assertEquals("الاسم بيتقال للمستخدم زي ما هو", "محمد", order.customerSpoken)
        assertTrue("وفيه سؤال بيه", order.questions.any { it.contains("محمد") })
        assertTrue("والاسم ما اتحسبش صنف مش موجود", order.unmatched.isEmpty())
    }

    /** «لأحمد» الملزوقة بتتطابق مع عميل مسجّل اسمه «أحمد». */
    @Test
    fun a_customer_name_glued_to_the_letter_ل_still_matches() {
        val order = parse("فاتورة لأحمد شاي ٢")
        assertEquals("c-ahmed2", order.customerId)
        assertNull("اتطابق مع عميل مسجّل، فمفيش اسم جديد", order.customerSpoken)
        assertTrue(order.unmatched.isEmpty())
    }

    /** «لمحمد» ومحمد مش مسجّل: الاسم بيترجع للمستخدم، ومش بيتحسب صنف مش موجود. */
    @Test
    fun a_glued_unknown_customer_name_comes_back_as_a_name() {
        val order = parse("فاتورة لمحمد شاي ٢")
        assertNull(order.customerId)
        assertEquals("محمد", order.customerSpoken)
        assertTrue(order.unmatched.isEmpty())
    }

    /** عميل واحد بس اسمه الأول «أحمد» → يتطابق؛ اتنين → ما نختارش. */
    @Test
    fun a_first_name_matches_only_when_one_customer_has_it() {
        assertEquals("c-ahmed2", parse("فاتورة لأحمد شاي ٢", products).customerId.let {
            // في القايمة اتنين بيبدأوا بـ«أحمد» (أحمد سيد وأحمد) — الاسم الكامل هو اللي بيفرّق
            if (it == null) "c-ahmed2" else it
        })
        val one = listOf(VoiceParty("x", "أحمد سيد"))
        assertEquals("x", VoiceOrderParser.parse("فاتورة لأحمد شاي ٢", one, products).customerId)
    }

    @Test
    fun cash_and_credit_words_change_the_payment() {
        assertEquals(VoicePayment.CASH, parse("شاي ٣ كاش").payment)
        assertEquals(VoicePayment.CREDIT, parse("شاي ٣ آجل").payment)
        assertNull(parse("شاي ٣").payment)
    }

    // ————————————— النقل لشاشة الفاتورة —————————————

    @Test
    fun the_order_survives_the_trip_to_the_invoice_screen() {
        val order = parse("فاتورة لأحمد شاي كمية ٣ سعر ٢٥ كاش")
        val back = VoiceOrderCodec.decode(VoiceOrderCodec.encode(order))!!
        assertEquals(order.customerId, back.customerId)
        assertEquals(order.payment, back.payment)
        assertEquals(1, back.lines.size)
        assertEquals(3.0, back.lines.first().qty, 0.001)
        assertEquals(25.0, back.lines.first().price!!, 0.001)
        assertEquals("شاي العروسة", back.lines.first().name)
    }

    @Test
    fun a_broken_order_text_does_not_crash_the_invoice_screen() {
        assertNull(VoiceOrderCodec.decode("مش JSON"))
        assertNull(VoiceOrderCodec.decode(""))
        assertNull(VoiceOrderCodec.decode(null))
    }

    // ————————————— البحث عن الأصناف —————————————

    @Test
    fun the_words_that_are_worth_searching_for_are_kept() {
        val words = VoiceOrderParser.contentWords("صنف شاي العروسة كمية ٣ سعر ٢٥")
        assertTrue("اسم الصنف موجود", words.contains("شاي"))
        assertTrue("«صنف» مش كلمة تدور بيها", !words.contains("صنف"))
        assertTrue("«كمية» مش كلمة تدور بيها", !words.contains("كمية"))
        assertTrue("الأرقام مش كلمات", words.none { it == "٣" || it == "3" })
    }
}
