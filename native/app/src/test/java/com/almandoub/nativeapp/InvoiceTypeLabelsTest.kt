package com.almandoub.nativeapp

import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * **ألفاظ الشاشة تتبع نوع الفاتورة** (٢ يناير ٢٠٢٧): «فاتورة باسم عميل» و«بيع سريع بدون عميل»
 * ملهاش معنى في فاتورة شراء. وكمان المندوب بيختفي في الشراء لأن عمولته على أنواع الشراء
 * صفر أصلًا (`Commission.counts` = بيع ومرتجع بيع بس).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class InvoiceTypeLabelsTest {

    init { EncryptedDb.forcePlainForTests = true }

    private fun field(a: NewInvoiceActivity, name: String): Any? {
        val f = NewInvoiceActivity::class.java.getDeclaredField(name)
        f.isAccessible = true
        return f.get(a)
    }

    private fun setType(a: NewInvoiceActivity, t: String) {
        val f = NewInvoiceActivity::class.java.getDeclaredField("type")
        f.isAccessible = true
        f.set(a, t)
        val paint = NewInvoiceActivity::class.java.getDeclaredMethod("paintTypes")
        paint.isAccessible = true
        paint.invoke(a)
    }

    @Test
    fun labels_follow_the_document_type() {
        val a = Robolectric.buildActivity(NewInvoiceActivity::class.java).create().get()
        val quick = field(a, "quickChip") as Button
        val named = field(a, "namedChip") as Button
        val rep = field(a, "repRowView") as LinearLayout

        setType(a, "cash_sale")
        assertEquals("بيع سريع بدون عميل", quick.text.toString())
        assertEquals("فاتورة باسم عميل", named.text.toString())
        assertEquals("المندوب ظاهر في البيع", View.VISIBLE, rep.visibility)

        setType(a, "purchase")
        assertEquals("شراء سريع بدون مورد", quick.text.toString())
        assertEquals("فاتورة باسم مورد", named.text.toString())
        assertEquals("المندوب مخفي في الشراء", View.GONE, rep.visibility)

        setType(a, "purchase_return")
        assertEquals("شراء سريع بدون مورد", quick.text.toString())
        assertEquals("فاتورة باسم مورد", named.text.toString())
        assertEquals(View.GONE, rep.visibility)

        setType(a, "sale_return")
        assertEquals("بيع سريع بدون عميل", quick.text.toString())
        assertEquals("فاتورة باسم عميل", named.text.toString())
        assertEquals("المندوب رجع في مرتجع البيع", View.VISIBLE, rep.visibility)
    }
}
