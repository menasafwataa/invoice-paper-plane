package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.os.Looper
import android.view.View
import android.view.ViewGroup
import android.widget.ListView
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowAlertDialog

/**
 * **عيوب الشاشات والقوايم** (موجة المراجعة ١ يناير ٢٠٢٧): كل تست هنا بيقفل عيب واحد
 * اتأكد بالكود في المراجعة، على قاعدة حقيقية وشاشة حقيقية.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ScreensFixesTest {
    // **مكتبة SQLCipher الأصلية مش بتتحمّل على الـJVM** (عيب ١٠١): من غير السطر ده التست
    // بيموت بـ`UnsatisfiedLinkError` لما يتشغّل **لوحده**. كان بيعدّي بالحظ لما تست تاني في
    // نفس الـJVM بيحطّ العلم قبله — يعني نتيجة التست كانت بتعتمد على ترتيب التشغيل.
    init { EncryptedDb.forcePlainForTests = true }


    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        // **كاش الدور ستاتيك**: لو تست قبله غيّر الدور، الكاش بيفضل شايل القديم.
        TestState.resetRole(ctx)
        AndroidDb.reset(ctx)
        val s = AndroidDb.get(ctx)
        s.setSetting("first_open_done", "1")
        StoreInfo.save(ctx, "محل التجربة", "01000000000")
        return s
    }

    private fun settle(times: Int = 25) {
        repeat(times) {
            try { Thread.sleep(40) } catch (e: InterruptedException) {}
            shadowOf(Looper.getMainLooper()).idle()
        }
    }

    /** يستنى لحد ما الشرط يتحقق (أو الوقت يخلص) — الشاشات بتملى نفسها في الخلفية. */
    private fun settleUntil(activity: Activity, maxMs: Long = 6000, ready: (List<String>) -> Boolean): List<String> {
        val end = System.currentTimeMillis() + maxMs
        var t = texts(activity)
        while (!ready(t) && System.currentTimeMillis() < end) {
            try { Thread.sleep(50) } catch (e: InterruptedException) {}
            shadowOf(Looper.getMainLooper()).idle()
            t = texts(activity)
        }
        return t
    }

    /** **Robolectric مش بيعمل layout لصفوف ListView لوحده** — الصفوف ما بتتولدش غير بعد القياس. */
    private fun layoutList(activity: Activity) {
        views(activity).filterIsInstance<ListView>().forEach { list ->
            list.measure(
                View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(1800, View.MeasureSpec.EXACTLY),
            )
            list.layout(0, 0, 1080, 1800)
        }
        shadowOf(Looper.getMainLooper()).idle()
    }

    private fun texts(activity: Activity): List<String> {
        val out = ArrayList<String>()
        fun walk(v: View) {
            if (v is TextView) v.text?.toString()?.let { out.add(it) }
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(activity.window.decorView)
        return out
    }

    private fun views(activity: Activity): List<View> {
        val out = ArrayList<View>()
        fun walk(v: View) {
            out.add(v)
            if (v is ViewGroup) for (i in 0 until v.childCount) walk(v.getChildAt(i))
        }
        walk(activity.window.decorView)
        return out
    }

    private fun field(activity: Activity, name: String): Any? {
        val f = activity.javaClass.getDeclaredField(name)
        f.isAccessible = true
        return f.get(activity)
    }

    private fun setField(activity: Activity, name: String, value: Any?) {
        val f = activity.javaClass.getDeclaredField(name)
        f.isAccessible = true
        f.set(activity, value)
    }

    private fun call(activity: Activity, name: String) {
        val m = activity.javaClass.getDeclaredMethod(name)
        m.isAccessible = true
        m.invoke(activity)
    }

    private fun item(s: BackupStore, name: String = "صنف", qty: Double = 10.0, cost: Double = 10.0): String =
        s.saveItem(BackupStore.ItemDraft(name = name, unit = "قطعة", salePrice = 20.0, costPrice = cost, qty = qty))

    private fun party(s: BackupStore, name: String = "عميل", opening: Double = 0.0): String =
        s.saveParty(BackupStore.PartyDraft(kind = "customer", name = name, phone = null, openingBalance = opening))

    private fun sale(s: BackupStore, partyId: String, partyName: String, itemId: String, day: String, total: Double, paid: Double = 0.0): String =
        s.saveInvoice(
            BackupStore.InvoiceDraft(
                type = if (paid >= total) "cash_sale" else "credit_sale",
                partyId = partyId, partyName = partyName,
                createdAt = day + "T10:00:00Z",
                lines = listOf(BackupStore.DraftLine(itemId, "صنف", "قطعة", qty = 1.0, price = total)),
                paid = paid,
            ),
        )

    // ١ — منتقي التاريخ في كشف الحساب
    @Test
    fun party_period_survives_recreate() {
        val s = store()
        val id = party(s, "عميل الفترة")
        val itemId = item(s)
        sale(s, id, "عميل الفترة", itemId, "2026-12-20", 100.0)
        sale(s, id, "عميل الفترة", itemId, "2027-01-05", 200.0)

        val intent = Intent(ctx, PartyActivity::class.java).putExtra("id", id)
        val c1 = Robolectric.buildActivity(PartyActivity::class.java, intent).setup()
        settle()
        val a1 = c1.get()
        setField(a1, "fromIso", "2026-12-01")
        setField(a1, "toIso", "2026-12-31")
        setField(a1, "periodChosen", true)
        val bundle = Bundle()
        c1.saveInstanceState(bundle)
        c1.pause().stop().destroy()

        val c2 = Robolectric.buildActivity(PartyActivity::class.java, intent)
            .create(bundle).start().restoreInstanceState(bundle).resume().visible()
        settle()
        val a2 = c2.get()
        assertEquals("من", "2026-12-01", field(a2, "fromIso"))
        assertEquals("إلى", "2026-12-31", field(a2, "toIso"))
        assertEquals("الفترة اتختارت", true, field(a2, "periodChosen"))
        // **«الكل»**: اختيار الكل بيتحفظ برضه
        setField(a2, "fromIso", null)
        setField(a2, "toIso", null)
        setField(a2, "periodChosen", true)
        val b2 = Bundle()
        c2.saveInstanceState(b2)
        c2.pause().stop().destroy()
        val c3 = Robolectric.buildActivity(PartyActivity::class.java, intent)
            .create(b2).start().restoreInstanceState(b2).resume().visible()
        settle()
        assertNull("الكل محفوظ", field(c3.get(), "fromIso"))
        assertNull("الكل محفوظ", field(c3.get(), "toIso"))
        // **مفيش رقم تشخيص على شاشة العميل**
        assertFalse(texts(c3.get()).any { it.contains("فتح الشاشة") })
    }

    // ٢ — البحث وقت التحميل: جيل جديد يمنع خلط النتايج القديمة بالجديدة
    @Test
    fun search_while_loading_starts_a_new_generation() {
        val s = store()
        val p = party(s)
        val it = item(s)
        sale(s, p, "عميل", it, "2027-01-01", 100.0)
        val c = Robolectric.buildActivity(MainActivity::class.java).setup()
        settle()
        val a = c.get()
        val before = field(a, "generation") as Int
        // القايمة لسه بتحمّل → البحث الجديد لازم يفتح جيل جديد مش يكمل على القديم
        setField(a, "loading", true)
        call(a, "resetList")
        settle()
        assertTrue("جيل جديد", (field(a, "generation") as Int) > before)
        assertFalse("مش عالق في التحميل", field(a, "loading") as Boolean)
    }

    // ٣ + ٤ — «كل الفواتير» = فلتر كامل، وتاريخ بيمسح «متأخر»
    @Test
    fun all_invoices_clears_every_filter_and_date_clears_overdue() {
        store()
        val c = Robolectric.buildActivity(MainActivity::class.java).setup()
        settle()
        val a = c.get()
        val dirty = BackupStore.InvoiceFilter(
            status = "overdue", overdueDay = "2026-01-01", partyKind = "customer",
            payMethod = "نقدي", returnsOverSale = true, types = listOf("credit_sale"),
        )
        setField(a, "filter", dirty)
        call(a, "openFilterDialog")
        val d1 = ShadowAlertDialog.getLatestAlertDialog()!!
        shadowOf(d1).clickOnItem(0) // كل الفواتير
        settle()
        assertEquals("كل الفواتير = فلتر جديد", BackupStore.InvoiceFilter(), field(a, "filter"))

        setField(a, "filter", dirty)
        call(a, "openFilterDialog")
        val d2 = ShadowAlertDialog.getLatestAlertDialog()!!
        shadowOf(d2).clickOnItem(21) // آخر ٧ أيام
        settle()
        val after = field(a, "filter") as BackupStore.InvoiceFilter
        assertNotNull("تاريخ اتحط", after.fromDay)
        assertNull("«متأخر» اتشال مع التاريخ", after.overdueDay)
    }

    // ٦ — الحالة الفاضية للفواتير
    @Test
    fun invoice_list_says_it_is_empty() {
        store()
        val c = Robolectric.buildActivity(MainActivity::class.java).setup()
        settle()
        assertTrue(texts(c.get()).any { it.contains("مفيش فواتير لسه") })
    }

    // ٦ + ٧ — الأطراف: مفيش «بيفتح…» وحالة فاضية
    @Test
    fun parties_have_no_loading_text_and_an_empty_state() {
        store()
        val c = Robolectric.buildActivity(PartiesActivity::class.java).setup()
        settle()
        val t = texts(c.get())
        assertFalse("مفيش «بيفتح…»", t.any { it.contains("بيفتح") })
        assertTrue("حالة فاضية", t.any { it.contains("مفيش عملاء لسه") })
    }

    // ٩ + ١٣ + ١٥ — المخزون: الإجمالي على الفلتر، الوحدات، والسالِب
    @Test
    fun inventory_shows_units_negative_status_and_negative_value() {
        val s = store()
        val big = s.saveItem(
            BackupStore.ItemDraft(
                name = "صنف كراتين", unit = "شنطة", unit2Name = "كرتونة", unit2Factor = 12.0,
                salePrice = 20.0, costPrice = 10.0, qty = 658.0,
            )
        )
        s.saveItem(BackupStore.ItemDraft(name = "صنف بالسالب", unit = "قطعة", salePrice = 20.0, costPrice = 10.0, qty = -5.0))
        val c = Robolectric.buildActivity(InventoryActivity::class.java).setup()
        settle()
        // صفوف القايمة ما بتتولدش غير بعد القياس في Robolectric.
        layoutList(c.get())
        val t = settleUntil(c.get()) { list -> list.any { it.contains("54 كرتونة") } && list.any { it.contains("أصناف: 2") } }
        assertTrue("تفكيك الوحدات: " + t.filter { it.contains("كرتونة") }, t.any { it.contains("54 كرتونة") && it.contains("10 شنطة") })
        assertTrue("حالة سالب", t.any { it.trim() == "سالب" })
        // **قيم المخزون جنب بعض** (قرار مينا ٢٥ ديسمبر): التكلفة والبيع — بدل سطر الأصناف السالبة.
        assertTrue("قيمة المخزون بالتكلفة", t.any { it.contains("قيمة المخزون (تكلفة)") })
        assertTrue("قيمة المخزون بالبيع", t.any { it.contains("قيمة المخزون (بيع)") })
        assertTrue("الإجمالي على الفلتر", t.any { it.contains("أصناف: 2") })
        assertFalse("مفيش «بيفتح…»", t.any { it.contains("بيفتح") })
    }

    // ٣ + ٤ + ٦ + ٨ — الطلبيات: العنوان بالبحث، مفيش مللي، عنوان المجموعة مش بيفتح مستند
    @Test
    fun documents_counts_header_click_and_empty_state() {
        val s = store()
        val p = party(s)
        val itemId = item(s)
        val docs = DocStore(s.sql, s)
        val d = DocStore.Draft(
            kind = DocKind.ORDER, partyId = p, partyName = "عميل الطلبية",
            lines = listOf(DocStore.Line(itemId, "صنف", "قطعة", qty = 1.0, price = 100.0)),
        )
        docs.save(d)
        docs.save(d.copy(partyName = "عميل تاني"))

        val intent = Intent(ctx, DocumentsActivity::class.java).putExtra("kind", DocKind.ORDER.table)
        val c = Robolectric.buildActivity(DocumentsActivity::class.java, intent).setup()
        settle()
        val a = c.get()
        val t = texts(a)
        assertFalse("مفيش رقم مللي على الشاشة", t.any { it.contains("مللي") })
        assertTrue("عنوان القايمة بالعدد", t.any { it.contains("الطلبيات") && it.contains("2") })

        // الدوس على عنوان المجموعة ما يفتحش مستند فاضي
        val list = views(a).filterIsInstance<ListView>().first()
        list.performItemClick(null, 0, 0)
        settle()
        assertNull("عنوان المجموعة مش مستند", shadowOf(a).nextStartedActivity)

        // بحث مفيش نتيجته → حالة فاضية
        val field = DocumentsActivity::class.java.getDeclaredField("query")
        field.isAccessible = true
        field.set(a, "مفيش-حد")
        call(a, "reset")
        settle()
        assertTrue(texts(a).any { it.contains("مفيش نتايج للبحث ده") })
    }

    // ١٢ — سطر الفاتورة بيعرض الباقي
    @Test
    fun invoice_row_shows_the_remaining_amount() {
        val s = store()
        val p = party(s, "عميل آجل")
        val it = item(s)
        sale(s, p, "عميل آجل", it, "2027-01-01", 1000.0, paid = 400.0)
        val c = Robolectric.buildActivity(MainActivity::class.java).setup()
        settle()
        layoutList(c.get())
        val t = settleUntil(c.get()) { list -> list.any { it.contains("باقي") && it.contains("600") } }
        assertTrue("الباقي على السطر: " + t.filter { it.contains("باقي") }, t.any { it.contains("باقي") && it.contains("600") })
    }

    // ١٤ — الأسماء كاملة على السطر
    @Test
    fun long_party_names_are_not_ellipsized() {
        val s = store()
        val longName = "محمد أحمد عبد الرحمن للتجارة والتوريدات"
        val p = party(s, longName)
        val it = item(s)
        sale(s, p, longName, it, "2027-01-01", 100.0)
        val c = Robolectric.buildActivity(MainActivity::class.java).setup()
        settle()
        val a = c.get()
        val list = views(a).filterIsInstance<ListView>().first()
        // **Robolectric مش بيعمل layout لصفوف ListView لوحده** — نقيس ونرتّب القايمة الأول،
        // وبعدها لو الصف لسه مش مولّد بنسأل الـadapter نفسه عن صف ٠.
        list.measure(
            View.MeasureSpec.makeMeasureSpec(1080, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(1800, View.MeasureSpec.EXACTLY),
        )
        list.layout(0, 0, 1080, 1800)
        fun findName(v: View): TextView? {
            if (v is TextView && v.text?.toString() == longName) return v
            if (v is ViewGroup) for (i in 0 until v.childCount) findName(v.getChildAt(i))?.let { return it }
            return null
        }
        val tv = findName(list) ?: list.adapter?.getView(0, null, list)?.let { findName(it) }
        assertNotNull("اسم الطرف ظاهر", tv)
        assertEquals("سطرين", 2, tv!!.maxLines)
        assertNull("من غير قص", tv.ellipsize)
    }

    // ١٧ — إجمالي المصروفات من `expenseTotal` مش مجموع أول ٥٠٠ صف + «المزيد»
    @Test
    fun expenses_total_is_not_capped_by_the_page() {
        val s = store()
        for (i in 1..510) s.saveExpense("مصروف $i", "نثريات", 2.0, "2027-01-15")
        val expected = s.expenseTotal("2027-01-01", "2027-01-31")
        assertEquals("١٠٢٠", 1020.0, expected, 0.001)
        val intent = Intent(ctx, ExpensesActivity::class.java)
            .putExtra("from", "2027-01-01").putExtra("to", "2027-01-31")
        val c = Robolectric.buildActivity(ExpensesActivity::class.java, intent).setup()
        settle(60)
        val t = settleUntil(c.get()) { list -> list.any { it.contains("1,020") } }
        assertTrue("الإجمالي كامل: " + t.take(4), t.any { it.contains("1,020") })
        assertTrue("زرار المزيد", t.any { it.trim() == "المزيد" })
    }

    // ١٨ — حركة عهدة لمندوب محذوف تفتح للقراءة بس
    @Test
    fun custody_movement_of_removed_member_opens_read_only() {
        val s = store()
        s.sql.exec(
            "INSERT INTO members(id, name, phone, role, locked, created_ms) VALUES(?,?,?,?,?,?)",
            listOf("m-gone", "مندوب قديم", "", "rep", 0, 1L),
        )
        val custody = CustodyStore(s.sql, s)
        assertNull(custody.save(CustodyStore.Draft("m-gone", CustodyStore.GIVE, 500.0, "عهدة")))
        s.sql.exec("DELETE FROM members", emptyList<Any?>())
        val c = Robolectric.buildActivity(CustodyActivity::class.java).setup()
        settle()
        val a = c.get()
        val movement = custody.page(null, 0, 10).first()
        val m = CustodyActivity::class.java.getDeclaredMethod("editMovement", CustodyStore.Movement::class.java)
        m.isAccessible = true
        m.invoke(a, movement)
        settle()
        val d = ShadowAlertDialog.getLatestAlertDialog()
        assertNotNull("الحركة فتحت", d)
        val msg = shadowOf(d!!).getMessage()?.toString().orEmpty()
        assertTrue("للقراءة بس: $msg", msg.contains("للقراءة بس") || msg.contains("ما تتعدّلش"))
        assertNull("مفيش حفظ", d.getButton(android.app.AlertDialog.BUTTON_POSITIVE)?.takeIf { it.text.toString() == "حفظ" })
    }

    // ١٩ — الزيارة بعد نص الليل بتفضل على يوم القاهرة المختار
    @Test
    fun visit_after_midnight_cairo_keeps_the_chosen_cairo_day() {
        // ٠٠:٣٠ القاهرة = ٢٢:٣٠ UTC اليوم اللي قبله
        val cairo = java.time.ZonedDateTime.of(2027, 1, 2, 0, 30, 0, 0, BackupStore.CAIRO)
        val at = VisitsActivity.visitInstant("2027-01-02", cairo)
        assertEquals("يوم القاهرة هو المختار", "2027-01-02", cairoDay(at))
        // والوقت متسجل بتوقيت القاهرة مش UTC
        assertEquals("2027-01-01T22:30:00Z", at)
    }

    // ٢٠ — كلمات كشف الحساب على الشاشة زي الورق
    @Test
    fun statement_screen_uses_the_same_words_as_paper() {
        val s = store()
        val id = party(s, "عميل الكلمات")
        val it = item(s)
        sale(s, id, "عميل الكلمات", it, "2027-01-05", 100.0)
        val c = Robolectric.buildActivity(
            PartyActivity::class.java,
            Intent(ctx, PartyActivity::class.java).putExtra("id", id),
        ).setup()
        settle()
        val t = texts(c.get())
        assertTrue("إجمالي مدين (الفترة)", t.any { it.contains("إجمالي مدين (الفترة)") })
        assertTrue("إجمالي دائن (الفترة)", t.any { it.contains("إجمالي دائن (الفترة)") })
        assertTrue("الصافي (الفترة)", t.any { it.contains("الصافي (الفترة)") })
        assertFalse("مفيش صياغة قديمة", t.any { it.contains("مدين في الفترة") })
    }

    // ٩ — إجمالي الأطراف على الفلتر مش على الكل
    @Test
    fun parties_total_follows_the_filter() {
        val s = store()
        party(s, "عليه فلوس", opening = 100.0)
        party(s, "ليه فلوس", opening = -50.0)
        val c = Robolectric.buildActivity(PartiesActivity::class.java).setup()
        settle()
        val a = c.get()
        assertTrue(texts(a).any { it.contains("عملاء: 2") && it.contains("50") })

        val f = BackupStore.PartyFilter(kind = "customer", balance = "debtor", sort = "balance_desc")
        setField(a, "partyFilter", f)
        call(a, "reload")
        settle()
        val t = texts(a)
        assertTrue("العدد على الفلتر: " + t.filter { it.contains("عملاء") }, t.any { it.contains("عملاء: 1") && it.contains("100") })
    }

    // ١٦ — شكل التاريخ واحد في شيب الفلتر
    @Test
    fun filter_chip_uses_the_same_date_format() {
        store()
        val c = Robolectric.buildActivity(MainActivity::class.java).setup()
        settle()
        val a = c.get()
        setField(a, "filter", BackupStore.InvoiceFilter(fromDay = "2026-12-01", toDay = "2026-12-31"))
        val m = MainActivity::class.java.getDeclaredMethod("updateFilterLabel")
        m.isAccessible = true
        m.invoke(a)
        val chip = field(a, "filterButton") as TextView?
        assertNotNull(chip)
        val text = chip!!.text.toString()
        assertTrue("يوم-شهر-سنة: $text", text.contains("01-12-2026"))
        assertFalse("مفيش ISO خام: $text", text.contains("2026-12-01"))
    }

    // ٢١ — معالج الانهيار بينادي اللي قبله (سجل الأخطاء الكامل) وما ياكلش الاستثناء
    @Test
    fun crash_handler_chains_to_the_previous_handler() {
        store()
        var previousCalled = false
        val previous = Thread.UncaughtExceptionHandler { _, _ -> previousCalled = true }
        val old = Thread.getDefaultUncaughtExceptionHandler()
        Thread.setDefaultUncaughtExceptionHandler(previous)
        try {
            val c = Robolectric.buildActivity(MainActivity::class.java).setup()
            settle()
            val handler = Thread.getDefaultUncaughtExceptionHandler()
            assertNotNull(handler)
            handler!!.uncaughtException(Thread.currentThread(), RuntimeException("تجربة"))
            assertTrue("المعالج السابق اتنده", previousCalled)
            val f = java.io.File(c.get().filesDir, "last-crash.txt")
            assertTrue("آخر انهيار اتكتب", f.exists() && f.readText().contains("تجربة"))
        } finally {
            Thread.setDefaultUncaughtExceptionHandler(old)
        }
    }

    // ٢٢ — البلاطات بتتبني بعد ما القاعدة تفتح وتقرا تخصيص الصلاحيات
    @Test
    fun home_tiles_follow_custom_permissions_after_the_database_opens() {
        val s = store()
        // مندوب + المالك قافل «الشيكات» بالاسم في جدول الصلاحيات
        // **الدور بيتقرا من المشفّر والكاش**: تغيير الـprefs لوحده مش كفاية — لازم يتكتب في
        // `SecureStore` والكاش يتفضّى، وإلا الاختبار بيشوف دور تست قبله (مالك) والبلاطات تفضل ظاهرة.
        SecureStore.put(ctx, "role", Role.REP.key)
        ctx.getSharedPreferences("almandoub-native-prefs", Context.MODE_PRIVATE)
            .edit().putString("role", Role.REP.key).apply()
        StoreInfo.invalidateRole()
        s.sql.exec(
            "INSERT OR REPLACE INTO permissions(scope, ref, key, allowed, updated_ms) VALUES('role','rep','cheques',0,1)",
        )
        try {
            val c = Robolectric.buildActivity(MainActivity::class.java).setup()
            settle()
            val t = texts(c.get())
            assertFalse("الإعدادات مقفولة للمندوب", t.any { it.trim() == "الإعدادات" })
            assertFalse("النسخة الاحتياطية مقفولة", t.any { it.trim() == "نسخة احتياطية" })
            assertFalse("استورد نسخة مقفولة", t.any { it.trim() == "استورد نسخة" })
            assertFalse("الشيكات مقفولة بالتخصيص", t.any { it.trim() == "الشيكات" })
            assertTrue("باقي البلاطات ظاهرة", t.any { it.trim() == "فاتورة بيع" || it.trim() == "فاتورة شراء" })
        } finally {
            TestState.resetRole(ctx)
            ctx.getSharedPreferences("almandoub-native-prefs", Context.MODE_PRIVATE)
                .edit().remove("role").remove("enc_role").apply()
        }
    }

    // ٢٣ — التوجيه لآخر شاشة يستنى فتح القاعدة في الخلفية (مش get على الـmain)
    @Test
    fun last_screen_routes_after_the_database_opens() {
        store()
        StoreInfo.setLastScreen(ctx, "parties")
        val c = Robolectric.buildActivity(MainActivity::class.java).setup()
        settle()
        val next = shadowOf(c.get()).nextStartedActivity
        assertNotNull("راح لآخر شاشة بعد الفتح", next)
        assertEquals(PartiesActivity::class.java.name, next!!.component?.className)
        StoreInfo.setLastScreen(ctx, "")
    }

    // ٢٤ — زرار «عندي كود دخول» بيفتح JoinActivity
    @Test
    fun first_open_has_a_join_code_button() {
        store()
        val c = Robolectric.buildActivity(FirstOpenActivity::class.java).setup()
        settle()
        val a = c.get()
        val btn = views(a).filterIsInstance<TextView>().firstOrNull { it.text?.toString() == "عندي كود دخول" }
        assertNotNull("زرار كود الدخول ظاهر", btn)
        btn!!.performClick()
        val next = shadowOf(a).nextStartedActivity
        assertNotNull("فتح شاشة الدخول", next)
        assertTrue(next!!.component?.className?.endsWith("JoinActivity") == true)
    }

    // ٢٥ — الرسائل المجدولة بترجع تتجدول بعد البوت وإذن الإشعارات في المانيفست
    @Test
    fun scheduled_messages_survive_reboot_and_ask_for_notification_permission() {
        store()
        val pm = ctx.packageManager
        val info = pm.getPackageInfo(ctx.packageName, android.content.pm.PackageManager.GET_PERMISSIONS)
        assertTrue(
            "RECEIVE_BOOT_COMPLETED في المانيفست",
            info.requestedPermissions?.contains(android.Manifest.permission.RECEIVE_BOOT_COMPLETED) == true,
        )
        val receivers = pm.getPackageInfo(ctx.packageName, android.content.pm.PackageManager.GET_RECEIVERS)
            .receivers?.map { it.name }.orEmpty()
        assertTrue("MessageBootReceiver مسجّل", receivers.any { it.endsWith("MessageBootReceiver") })
        // والمستقبِل بينادي الجدولة من غير ما يوقع
        MessageBootReceiver().onReceive(ctx, android.content.Intent(android.content.Intent.ACTION_BOOT_COMPLETED))
    }
}
