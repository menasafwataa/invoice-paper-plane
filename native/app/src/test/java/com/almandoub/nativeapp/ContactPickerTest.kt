package com.almandoub.nativeapp

import android.Manifest
import android.content.Intent
import android.provider.ContactsContract
import android.widget.Button
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows
import org.robolectric.annotation.Config
import org.robolectric.RobolectricTestRunner

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [33])
class ContactPickerTest {
    // **مكتبة SQLCipher الأصلية مش بتتحمّل على الـJVM** (عيب ١٠١): من غير السطر ده التست
    // بيموت بـ`UnsatisfiedLinkError` لما يتشغّل **لوحده**. كان بيعدّي بالحظ لما تست تاني في
    // نفس الـJVM بيحطّ العلم قبله — يعني نتيجة التست كانت بتعتمد على ترتيب التشغيل.
    init { EncryptedDb.forcePlainForTests = true }

    @Test
    fun tapping_the_button_opens_the_android_contacts_picker() {
        val app = RuntimeEnvironment.getApplication()
        AndroidDb.reset(app)
        Shadows.shadowOf(app).grantPermissions(Manifest.permission.READ_CONTACTS)
        val activity = Robolectric.buildActivity(PartyEditActivity::class.java).setup().get()

        val button = activity.window.decorView.findViewWithTag<Button>("partyContactPicker")
        button.performClick()

        val picker = Shadows.shadowOf(activity).nextStartedActivity
        assertEquals(Intent.ACTION_PICK, picker.action)
        assertEquals(ContactsContract.Contacts.CONTENT_URI, picker.data)
    }
}
