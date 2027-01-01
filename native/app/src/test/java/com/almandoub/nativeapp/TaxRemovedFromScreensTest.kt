package com.almandoub.nativeapp

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **الضريبة اتشالت من الشاشات** (قرار مينا، ١٩ ديسمبر ٢٠٢٦: «لا احنا نشيلها خالص الضريبه»).
 *
 * اللي التست ده بيحرسه:
 * - شاشة الإعدادات مفيهاش خانة نسبة ضريبة ولا سطر بيتكلم عنها.
 * - شاشة عرض السعر مفيهاش خانة «ضريبة».
 * - **المستند القديم ما بيخسرش حاجة**: عرض سعر قديم عليه سطر «ضريبة» بيفضل على المستند زي ما
 *   هو عند التعديل، وإجماليه ما بيتغيّرش — الشاشة بس اللي مابقتش تعرضه ولا تعدّله.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class TaxRemovedFromScreensTest {

    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private fun store(): BackupStore {
        AndroidDb.reset(ctx)
        return AndroidDb.get(ctx)
    }

    private fun texts(v: View?, out: MutableList<String> = ArrayList()): List<String> {
        when (v) {
            is TextView -> out.add(v.text?.toString().orEmpty())
            is ViewGroup -> for (i in 0 until v.childCount) texts(v.getChildAt(i), out)
        }
        return out
    }

    private fun onScreen(a: Activity): List<String> =
        texts(a.window.decorView).filter { it.isNotBlank() }

    @Test
    fun settings_screen_has_no_tax_percentage_field() {
        store()
        val a = Robolectric.buildActivity(SettingsActivity::class.java).setup().get()
        val all = onScreen(a)
        assertFalse(
            "مفيش أي كلام عن الضريبة في الإعدادات: " + all.filter { it.contains("ضريب") },
            all.any { it.contains("ضريب") },
        )
        // وباقي الإعدادات زي ما هي — الحذف ما شالش الشاشة معاه.
        assertTrue("رمز العملة لسه موجود", all.any { it.contains("رمز العملة") })
    }

    @Test
    fun the_quote_screen_has_no_tax_field() {
        store()
        val intent = Intent(ctx, NewDocumentActivity::class.java).putExtra("kind", DocKind.QUOTE.table)
        val a = Robolectric.buildActivity(NewDocumentActivity::class.java, intent).setup().get()
        val all = onScreen(a)
        assertFalse(
            "مفيش خانة ضريبة في عرض السعر: " + all.filter { it.contains("ضريب") },
            all.any { it.contains("ضريب") },
        )
        assertTrue("الخصم لسه موجود", all.any { it == "الخصم" })
        assertTrue("الإضافات لسه موجودة", all.any { it == "إضافات" })
    }

    @Test
    fun an_old_quote_keeps_its_stored_tax_line_when_edited() {
        val db = store()
        val docs = DocStore(db.sql, db)
        val id = docs.save(
            DocStore.Draft(
                kind = DocKind.QUOTE,
                partyId = null,
                partyName = "عميل",
                lines = listOf(DocStore.Line(null, "بضاعة", null, qty = 1.0, price = 100.0)),
                extras = listOf(DocStore.Extra("ضريبة", 14.0)),
            ),
        )
        val before = docs.get(id)!!
        val a = Robolectric.buildActivity(
            NewDocumentActivity::class.java,
            Intent(ctx, NewDocumentActivity::class.java)
                .putExtra("kind", DocKind.QUOTE.table)
                .putExtra("id", id),
        ).setup().get()

        val draft = a.draftForTest()
        val tax = draft.extras.firstOrNull { it.name == "ضريبة" }
        assertNotNull("سطر الضريبة المحفوظ بيفضل على المستند", tax)
        assertEquals(14.0, tax!!.amount, 0.001)
        assertEquals("إجمالي المستند القديم ما بيتغيّرش", before.total, draft.total, 0.001)
    }
}
