package com.almandoub.nativeapp

import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import android.widget.FrameLayout
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.After
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * **الحالة اللي بيتحكم بيها هي نفس حالة الترخيص** (`StoreInfo.isPaid`)، مش شرط جديد:
 * من غير تفعيل، زرار المسح في شاشة الصنف وشاشة الفاتورة بيقول «ميزة مدفوعة» والكاميرا ما بتفتحش؛
 * وبعد التفعيل بيمرّ عادي.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class BarcodeScanGateTest {
    // **مكتبة SQLCipher الأصلية مش بتتحمّل على الـJVM** (عيب ١٠١): من غير السطر ده التست
    // بيموت بـ`UnsatisfiedLinkError` لما يتشغّل **لوحده**. كان بيعدّي بالحظ لما تست تاني في
    // نفس الـJVM بيحطّ العلم قبله — يعني نتيجة التست كانت بتعتمد على ترتيب التشغيل.
    init { EncryptedDb.forcePlainForTests = true }


    private val ctx: Context get() = RuntimeEnvironment.getApplication()

    private val testCode = "V2.201000000000.2099-12-31.TEST"

    /**
     * **تفعيل للاختبار**: بنحقن دالة تحقق بدل المفتاح الحقيقي.
     *
     * قبل كده كان بيكتب كود وهمي غير موقّع ويفترض إنه يعدي — وده بالظبط اللي اتقفل: الترخيص
     * بيتحقق منه بالتوقيع **كل مرة**. الاختبار ده بيقيس **البوابة** (المنع قبل التفعيل والمرور
     * بعده)، مش التشفير، فبيحقن تحققًا مزيّفًا للكود بتاعه وبس. الإنتاج ما بيشوفش الحقن ده.
     */
    private fun activate() {
        val device = StoreInfo.deviceFingerprint(ctx)
        LicenseStore.verifier = { code, d, today ->
            if (code == testCode && d == device) {
                License.Result.Ok(License.License(code, "2099-12-31", "201000000000", d))
            } else {
                License.Result.Bad("الكود غلط أو متعدّل.")
            }
        }
        StoreInfo.saveLicense(ctx, testCode, "2099-12-31", "201000000000", device)
    }

    /** **مفيش حقن بيفضل شغّال بعد الاختبار**: التحقق الحقيقي بيرجع زي ما كان. */
    @After
    fun clearVerifier() {
        LicenseStore.resetVerifier()
    }

    @Test
    fun the_scan_button_is_visible_but_blocked_until_the_license_is_activated() {
        AndroidDb.reset(ctx)

        val edit = Robolectric.buildActivity(ItemEditActivity::class.java).setup().get()
        assertNotNull("شاشة الصنف: المنع برسالة مش بإخفاء الزرار", edit.scanGate())
        assertTrue(edit.scanGate()!!.contains("النسخة المدفوعة"))

        val invoice = Robolectric.buildActivity(NewInvoiceActivity::class.java).setup().get()
        assertNotNull("شاشة الفاتورة: نفس الحكم", invoice.scanGate())

        activate()

        val editPaid = Robolectric.buildActivity(ItemEditActivity::class.java).setup().get()
        assertNull("بعد التفعيل بيمرّ", editPaid.scanGate())
        val invoicePaid = Robolectric.buildActivity(NewInvoiceActivity::class.java).setup().get()
        assertNull("وبعد التفعيل بيمرّ في الفاتورة كمان", invoicePaid.scanGate())
    }

    @Test
    fun the_camera_screen_does_not_open_when_the_license_is_not_activated() {
        AndroidDb.reset(ctx)
        val scan = Robolectric.buildActivity(BarcodeScanActivity::class.java).setup().get()
        assertNotNull(scan.gate())
        // الكاميرا ما فتحتش: الشاشة ما بنتش محتواها أصلًا (الشاشة اللي فيها المعاينة).
        val content = scan.findViewById<ViewGroup>(android.R.id.content)
        assertTrue("مفيش شاشة كاميرا", (content?.childCount ?: 0) == 0)
    }

    /** الأيقونة **جوّه** خانة البحث نفسها، مش زرار لوحدها جنبها (تعديل مينا، ١ يناير ٢٠٢٧). */
    @Test
    fun the_camera_icon_sits_inside_the_item_search_field() {
        AndroidDb.reset(ctx)
        activate()
        val label = Robolectric.buildActivity(LabelActivity::class.java).setup().get()
        val icon = tagged(label.window.decorView, "barcode-scan")
        assertNotNull("أيقونة المسح موجودة في شاشة الليبل", icon)
        val box = icon!!.parent as? FrameLayout
        assertNotNull("الأيقونة جوّه بلاطة الخانة", box)
        var hasField = false
        for (i in 0 until (box?.childCount ?: 0)) if (box!!.getChildAt(i) is EditText) hasField = true
        assertTrue("الخانة والأيقونة في نفس البلاطة", hasField)
    }

    private fun tagged(view: View, tag: String): View? {
        if (view.tag == tag) return view
        if (view is ViewGroup) {
            for (i in 0 until view.childCount) tagged(view.getChildAt(i), tag)?.let { return it }
        }
        return null
    }
}
